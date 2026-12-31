use std::collections::{BTreeMap, BTreeSet};

use rusqlite::types::{Value, ValueRef};
use rusqlite::{params, params_from_iter, Connection, Row};

use crate::utils::errors::CrmResult;

use super::model::{
    invalid, limit, tag_link_id, Kind, Scalar, Schema, TransferRow, MAX_BYTES, MAX_ROWS,
};

#[derive(serde::Serialize)]
pub(super) struct LocalRow {
    pub row: TransferRow,
    pub archived: bool,
}

pub(super) fn export_rows(conn: &Connection) -> CrmResult<Vec<TransferRow>> {
    let mut records = Vec::new();
    let mut text_bytes = 0;
    for kind in Kind::ALL {
        let schema = kind.schema();
        let sql = if kind == Kind::TagLink {
            // Both tag storage generations are still read by the application.
            "SELECT '', '', 0, entity_type, entity_id, tag_id FROM entity_tags
             UNION
             SELECT '', '', 0, entity_type, entity_id, tag_id
             FROM tag_links WHERE deleted_at IS NULL"
                .to_string()
        } else {
            let only_active = if schema.archived {
                " WHERE deleted_at IS NULL"
            } else {
                ""
            };
            format!(
                "SELECT {} FROM {}{} ORDER BY {}",
                projection(schema),
                schema.table,
                only_active,
                schema.key,
            )
        };
        let mut statement = conn.prepare(&sql)?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let mut record = decode(kind, row)?.row;
            if kind == Kind::Tag
                && !record
                    .text("color")
                    .is_some_and(super::super::notes_tags::valid_tag_color)
            {
                record.fields.insert(
                    "color".to_string(),
                    Scalar::Text(crate::storage::tags::DEFAULT_TAG_COLOR.to_string()),
                );
            }
            if kind == Kind::TagLink {
                record.id = tag_link_id(&record);
            }
            text_bytes += row_bytes(&record);
            if records.len() >= MAX_ROWS || text_bytes > MAX_BYTES {
                return Err(limit(
                    "This CRM exceeds the 32 MiB or 50,000-record transfer limit",
                ));
            }
            records.push(record);
        }
    }

    // Old references can point to soft-deleted records. A portable active-only
    // package cannot carry those references or their hidden parent records.
    let live: BTreeSet<_> = records
        .iter()
        .filter(|row| row.kind.parent() || row.kind == Kind::Tag)
        .map(|row| (row.kind, row.id.clone()))
        .collect();
    let is_active = |kind, id: &str| live.contains(&(kind, id.to_owned()));
    let mut relationships = BTreeSet::new();
    let mut active = Vec::new();
    for mut row in records {
        for (field, kind) in row.optional_refs() {
            if row.text(field).is_some_and(|id| !is_active(*kind, id)) {
                row.fields.insert((*field).to_string(), Scalar::Null);
            }
        }
        let Ok(references) = row.required_refs() else {
            // Older versions could create notes on types absent in current UI.
            continue;
        };
        if !references.iter().all(|(kind, id)| is_active(*kind, id)) {
            continue;
        }
        let key = row.natural_key();
        if key.is_empty()
            || relationships.insert((
                row.kind,
                key.into_iter().map(str::to_owned).collect::<Vec<_>>(),
            ))
        {
            active.push(row);
        }
    }
    Ok(active)
}

pub(super) fn row_bytes(row: &TransferRow) -> usize {
    row.id.len()
        + row.created_at.len()
        + row
            .fields
            .iter()
            .map(|(name, value)| name.len() + value.text().map_or(16, str::len))
            .sum::<usize>()
}

pub(super) fn read_local(conn: &Connection, incoming: &TransferRow) -> CrmResult<Option<LocalRow>> {
    let kind = incoming.kind;
    if kind == Kind::TagLink {
        return read_tag_membership(conn, incoming);
    }

    let schema = kind.schema();
    let base = format!("SELECT {} FROM {}", projection(schema), schema.table);
    let read = |sql: &str, values: &[&str]| -> CrmResult<Option<LocalRow>> {
        let mut statement = conn.prepare_cached(sql)?;
        let mut rows = statement.query(params_from_iter(values))?;
        rows.next()?.map(|row| decode(kind, row)).transpose()
    };

    let by_id = read(&format!("{base} WHERE {} = ?", schema.key), &[&incoming.id])?;
    let natural = kind.natural_fields();
    if natural.is_empty() {
        if by_id.is_none() && kind == Kind::Tag {
            return read(
                &format!("{base} WHERE name = ?"),
                &[incoming.text("name").unwrap_or_default()],
            );
        }
        return Ok(by_id);
    }

    let values = incoming.natural_key();
    if by_id
        .as_ref()
        .is_some_and(|local| local.row.natural_key() != values)
    {
        return Err(invalid(
            "A relationship ID identifies different records in the two copies",
        ));
    }
    let predicate = natural
        .iter()
        .map(|field| format!("{field} = ?"))
        .collect::<Vec<_>>()
        .join(" AND ");
    // Re-adding a relationship creates a fresh link ID. Prefer the actual
    // active relationship, then remember any tombstone for the same endpoints.
    read(
        &format!(
            "{base} WHERE {predicate}
                 ORDER BY deleted_at IS NOT NULL, created_at, id LIMIT 1"
        ),
        &values,
    )
}

pub(super) fn has_archived_mirror(conn: &Connection, incoming: &TransferRow) -> CrmResult<bool> {
    if incoming.kind == Kind::Deal {
        let Some(contact_id) = incoming.text("contact_id") else {
            return Ok(false);
        };
        return Ok(conn
            .prepare_cached(
                "SELECT COALESCE(MIN(deleted_at IS NOT NULL), 0)
             FROM deal_contacts WHERE deal_id = ?1 AND contact_id = ?2",
            )?
            .query_row(params![incoming.id, contact_id], |row| row.get(0))?);
    }
    if incoming.kind == Kind::Activity {
        let mut statement = conn.prepare_cached(
            "SELECT COALESCE(MIN(deleted_at IS NOT NULL), 0)
             FROM activity_links
             WHERE activity_id = ?1 AND entity_type = ?2 AND entity_id = ?3",
        )?;
        for (field, kind) in [("contact_id", "contact"), ("deal_id", "deal")] {
            if let Some(id) = incoming.text(field) {
                let archived: bool =
                    statement.query_row(params![incoming.id, kind, id], |row| row.get(0))?;
                if archived {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}

pub(super) fn tag_name_taken(
    conn: &Connection,
    incoming: &TransferRow,
    local: &LocalRow,
) -> CrmResult<bool> {
    let name = incoming.text("name");
    if incoming.kind != Kind::Tag || local.row.text("name") == name {
        return Ok(false);
    }
    Ok(conn
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM tags WHERE name = ?1 AND id <> ?2)")?
        .query_row(params![name, local.row.id], |row| row.get(0))?)
}

fn read_tag_membership(conn: &Connection, incoming: &TransferRow) -> CrmResult<Option<LocalRow>> {
    let matching = conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM entity_tags WHERE entity_type = ?1 AND entity_id = ?2 AND tag_id = ?3)
             OR EXISTS(SELECT 1 FROM tag_links WHERE entity_type = ?1 AND entity_id = ?2 AND tag_id = ?3 AND deleted_at IS NULL),
                EXISTS(SELECT 1 FROM tag_links WHERE entity_type = ?1 AND entity_id = ?2 AND tag_id = ?3)",
    )?.query_row(params_from_iter(incoming.natural_key()), |row| {
        Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?))
    })?;
    if !matching.0 && !matching.1 {
        return Ok(None);
    }
    Ok(Some(LocalRow {
        row: incoming.clone(),
        archived: !matching.0,
    }))
}

pub(super) fn write_row(
    conn: &Connection,
    incoming: &TransferRow,
    local: Option<&LocalRow>,
    device_id: &str,
    now: &str,
) -> CrmResult<()> {
    let schema = incoming.kind.schema();
    if incoming.kind == Kind::TagLink {
        let values = incoming.natural_key();
        conn.execute(
            "INSERT INTO entity_tags (entity_type, entity_id, tag_id) VALUES (?, ?, ?)",
            params_from_iter(values),
        )?;
    }

    let mut values: Vec<Value> = schema
        .fields
        .iter()
        .map(|field| to_sql_value(&incoming.fields[field.name]))
        .collect();
    let mut fields = schema
        .fields
        .iter()
        .map(|field| field.column)
        .collect::<Vec<_>>();
    fields.push("device_id");
    values.push(Value::Text(device_id.to_owned()));
    if schema.updated {
        fields.push("updated_at");
        values.push(Value::Text(now.to_owned()));
    }

    let sql = if let Some(local) = local {
        let assignments = fields
            .iter()
            .map(|field| format!("{field} = ?"))
            .collect::<Vec<_>>()
            .join(", ");
        values.push(Value::Text(local.row.id.clone()));
        format!(
            "UPDATE {} SET {assignments} WHERE {} = ?",
            schema.table, schema.key
        )
    } else {
        fields.extend([schema.key, "created_at"]);
        values.push(Value::Text(incoming.id.clone()));
        values.push(Value::Text(incoming.created_at.clone()));
        let parameters = vec!["?"; fields.len()].join(", ");
        format!(
            "INSERT INTO {} ({}) VALUES ({parameters})",
            schema.table,
            fields.join(", ")
        )
    };
    let written = conn.execute(&sql, params_from_iter(values))?;
    if written != 1 {
        return Err(invalid("A local record changed during folder merge"));
    }
    Ok(())
}

pub(super) fn sync_deal_contact_primary(conn: &Connection, deal_id: &str) -> CrmResult<()> {
    conn.execute(
        "UPDATE deal_contacts
         SET is_primary = (contact_id IS (SELECT contact_id FROM deals WHERE id = ?1))
         WHERE deal_id = ?1 AND deleted_at IS NULL
           AND is_primary <> (contact_id IS (SELECT contact_id FROM deals WHERE id = ?1))",
        params![deal_id],
    )?;
    Ok(())
}

fn projection(schema: Schema) -> String {
    let mut fields = vec![
        schema.key,
        "created_at",
        if schema.archived {
            "deleted_at IS NOT NULL"
        } else {
            "0"
        },
    ];
    fields.extend(schema.fields.iter().map(|field| field.column));
    fields.join(", ")
}

fn decode(kind: Kind, row: &Row<'_>) -> CrmResult<LocalRow> {
    let mut fields = BTreeMap::new();
    for (index, field) in kind.schema().fields.iter().enumerate() {
        let value = match row.get_ref(index + 3)? {
            ValueRef::Null => Scalar::Null,
            ValueRef::Integer(value) => Scalar::Integer(value),
            ValueRef::Real(value) => Scalar::Real(value),
            ValueRef::Text(_) => Scalar::Text(row.get(index + 3)?),
            ValueRef::Blob(_) => return Err(invalid("Unsupported value in local CRM record")),
        };
        fields.insert(field.name.to_owned(), value);
    }
    Ok(LocalRow {
        row: TransferRow {
            kind,
            id: row.get(0)?,
            created_at: row.get(1)?,
            fields,
        },
        archived: row.get(2)?,
    })
}

fn to_sql_value(value: &Scalar) -> Value {
    match value {
        Scalar::Null => Value::Null,
        Scalar::Text(value) => Value::Text(value.clone()),
        Scalar::Integer(value) => Value::Integer(*value),
        Scalar::Real(value) => Value::Real(*value),
    }
}
