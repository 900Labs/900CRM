use std::collections::{BTreeMap, BTreeSet};

use serde::de::{Error, MapAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};

use crate::crm_engine::deals::validate_deal_value;
use crate::utils::datetime::normalize_activity_due;
use crate::utils::errors::{CrmError, CrmResult};

pub(super) const VERSION: u32 = 1;
pub(super) const FORMAT: &str = "900crm-folder-merge";
pub(super) const MAX_BYTES: usize = 32 * 1024 * 1024;
pub(super) const MAX_ROWS: usize = 50_000;
pub(super) const MAX_CONFLICT_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Kind {
    Organization,
    Contact,
    Deal,
    Activity,
    Note,
    Tag,
    Quote,
    DealContact,
    ActivityLink,
    TagLink,
}

#[derive(Clone, Copy)]
pub(super) struct Schema {
    pub table: &'static str,
    pub key: &'static str,
    pub fields: &'static [Field],
    pub updated: bool,
    pub archived: bool,
}

#[derive(Clone, Copy)]
pub(super) struct Field {
    pub name: &'static str,
    pub column: &'static str,
    pub value_type: ValueType,
}

#[derive(Clone, Copy)]
pub(super) enum ValueType {
    Text,
    OptionalText,
    Money,
    Percent,
    Boolean,
}

macro_rules! fields {
    ($($name:ident $(as $column:ident)? : $value_type:ident),* $(,)?) => {
        &[$(Field {
            name: stringify!($name),
            column: fields!(@column $name $(as $column)?),
            value_type: ValueType::$value_type,
        }),*]
    };
    (@column $name:ident as $column:ident) => { stringify!($column) };
    (@column $name:ident) => { stringify!($name) };
}

impl Kind {
    pub const ALL: [Self; 10] = [
        Self::Organization,
        Self::Contact,
        Self::Deal,
        Self::Activity,
        Self::Note,
        Self::Tag,
        Self::Quote,
        Self::DealContact,
        Self::ActivityLink,
        Self::TagLink,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Organization => "organization",
            Self::Contact => "contact",
            Self::Deal => "deal",
            Self::Activity => "activity",
            Self::Note => "note",
            Self::Tag => "tag",
            Self::Quote => "quote",
            Self::DealContact => "deal_contact",
            Self::ActivityLink => "activity_link",
            Self::TagLink => "tag_link",
        }
    }

    pub fn schema(self) -> Schema {
        let (table, fields, updated): (&str, &[Field], bool) = match self {
            Self::Organization => (
                "organizations",
                fields![
                    name: Text, email: OptionalText, phone: OptionalText, website: OptionalText,
                    address_line1: OptionalText, address_line2: OptionalText, city: OptionalText,
                    region: OptionalText, country: OptionalText, postal_code: OptionalText,
                    source: OptionalText, description: OptionalText, owner: OptionalText,
                ],
                true,
            ),
            Self::Contact => (
                "contacts",
                fields![
                    contact_type: Text, first_name: Text, last_name: Text, org_name: Text,
                    email: Text, phone: Text, address: Text, city: Text, country: Text,
                    org_id: OptionalText, notes: Text, organization_id: OptionalText,
                    title: OptionalText, whatsapp: OptionalText, address_line1: OptionalText,
                    address_line2: OptionalText, region: OptionalText, postal_code: OptionalText,
                    source: OptionalText, description: OptionalText, lifecycle: Text,
                    owner: OptionalText,
                ],
                true,
            ),
            Self::Deal => (
                "deals",
                fields![
                    title: Text, value: Money, currency: Text, stage: Text, probability: Percent,
                    expected_close: OptionalText, contact_id: OptionalText,
                    organization_id: OptionalText, notes: Text, owner: OptionalText,
                ],
                true,
            ),
            Self::Activity => (
                "activities",
                fields![
                    activity_type: Text, title: Text, description: Text, due_date: OptionalText,
                    completed: Boolean, contact_id: OptionalText, deal_id: OptionalText,
                ],
                true,
            ),
            Self::Note => (
                "notes",
                fields![content: Text, body: OptionalText, entity_type: Text, entity_id: Text],
                true,
            ),
            Self::Tag => ("tags", fields![name: Text, color: Text], true),
            Self::Quote => ("deal_quotes", fields![quote as data_json: Text], true),
            Self::DealContact => (
                "deal_contacts",
                fields![deal_id: Text, contact_id: Text, role: OptionalText],
                false,
            ),
            Self::ActivityLink => (
                "activity_links",
                fields![activity_id: Text, entity_type: Text, entity_id: Text],
                false,
            ),
            Self::TagLink => (
                "tag_links",
                fields![entity_type: Text, entity_id: Text, tag_id: Text],
                false,
            ),
        };
        Schema {
            table,
            key: if self == Self::Quote { "deal_id" } else { "id" },
            fields,
            updated,
            archived: self != Self::Quote,
        }
    }

    pub fn natural_fields(self) -> &'static [&'static str] {
        match self {
            Self::DealContact => &["deal_id", "contact_id"],
            Self::ActivityLink => &["activity_id", "entity_type", "entity_id"],
            Self::TagLink => &["entity_type", "entity_id", "tag_id"],
            _ => &[],
        }
    }

    pub fn parent(self) -> bool {
        matches!(
            self,
            Self::Organization | Self::Contact | Self::Deal | Self::Activity
        )
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(untagged)]
pub(super) enum Scalar {
    Text(String),
    Integer(i64),
    Real(f64),
    Null,
}

impl Scalar {
    pub fn text(&self) -> Option<&str> {
        match self {
            Self::Text(value) => Some(value),
            _ => None,
        }
    }

    pub fn display(&self) -> Option<String> {
        match self {
            Self::Text(value) => Some(value.clone()),
            Self::Integer(value) => Some(value.to_string()),
            Self::Real(value) => Some(value.to_string()),
            Self::Null => None,
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Package {
    pub format: String,
    pub version: u32,
    pub package_id: String,
    pub exported_at: String,
    pub records: Vec<TransferRow>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct TransferRow {
    pub kind: Kind,
    pub id: String,
    pub created_at: String,
    #[serde(deserialize_with = "unique_fields")]
    pub fields: BTreeMap<String, Scalar>,
}

fn unique_fields<'de, D>(deserializer: D) -> Result<BTreeMap<String, Scalar>, D::Error>
where
    D: Deserializer<'de>,
{
    struct UniqueFields;
    impl<'de> Visitor<'de> for UniqueFields {
        type Value = BTreeMap<String, Scalar>;

        fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
            formatter.write_str("distinct business field names")
        }

        fn visit_map<M>(self, mut source: M) -> Result<Self::Value, M::Error>
        where
            M: MapAccess<'de>,
        {
            let mut fields = BTreeMap::new();
            while let Some((name, value)) = source.next_entry()? {
                if fields.insert(name, value).is_some() {
                    return Err(M::Error::custom("duplicate business field"));
                }
            }
            Ok(fields)
        }
    }
    deserializer.deserialize_map(UniqueFields)
}

impl TransferRow {
    pub fn text(&self, field: &str) -> Option<&str> {
        self.fields.get(field)?.text()
    }

    pub fn natural_key(&self) -> Vec<&str> {
        self.kind
            .natural_fields()
            .iter()
            .filter_map(|field| self.text(field))
            .collect()
    }

    pub fn optional_refs(&self) -> &'static [(&'static str, Kind)] {
        match self.kind {
            Kind::Contact => &[
                ("org_id", Kind::Contact),
                ("organization_id", Kind::Organization),
            ],
            Kind::Deal => &[
                ("contact_id", Kind::Contact),
                ("organization_id", Kind::Organization),
            ],
            Kind::Activity => &[("contact_id", Kind::Contact), ("deal_id", Kind::Deal)],
            _ => &[],
        }
    }

    pub fn required_refs(&self) -> CrmResult<Vec<(Kind, &str)>> {
        let mut refs = Vec::new();
        match self.kind {
            Kind::DealContact => {
                refs.push((Kind::Deal, self.required_text("deal_id")?));
                refs.push((Kind::Contact, self.required_text("contact_id")?));
            }
            Kind::ActivityLink => {
                refs.push((Kind::Activity, self.required_text("activity_id")?));
                let parent = self.parent_ref()?;
                if parent.0 == Kind::Activity {
                    return Err(invalid("Activities cannot link to another activity"));
                }
                refs.push(parent);
            }
            Kind::TagLink => {
                refs.push((Kind::Tag, self.required_text("tag_id")?));
                refs.push(self.parent_ref()?);
            }
            Kind::Note => refs.push(self.parent_ref()?),
            Kind::Quote => refs.push((Kind::Deal, &self.id)),
            _ => {}
        }
        Ok(refs)
    }

    pub fn dependencies(&self) -> CrmResult<Vec<(Kind, &str)>> {
        let mut dependencies = self.required_refs()?;
        dependencies.extend(
            self.optional_refs()
                .iter()
                .filter_map(|(name, kind)| self.text(name).map(|id| (*kind, id))),
        );
        Ok(dependencies)
    }

    pub fn label(&self) -> String {
        if self.kind == Kind::Contact {
            let name = format!(
                "{} {}",
                self.text("first_name").unwrap_or_default(),
                self.text("last_name").unwrap_or_default(),
            );
            if !name.trim().is_empty() {
                return name.trim().chars().take(180).collect();
            }
        }
        ["name", "title", "org_name", "email", "body", "content"]
            .iter()
            .filter_map(|field| self.text(field))
            .find(|value| !value.trim().is_empty())
            .unwrap_or(&self.id)
            .chars()
            .take(180)
            .collect()
    }

    fn required_text(&self, name: &str) -> CrmResult<&str> {
        self.text(name)
            .ok_or_else(|| invalid("Missing relationship identifier"))
    }

    fn parent_ref(&self) -> CrmResult<(Kind, &str)> {
        let kind = match self.required_text("entity_type")? {
            "organization" => Kind::Organization,
            "contact" => Kind::Contact,
            "deal" => Kind::Deal,
            "activity" => Kind::Activity,
            _ => return Err(invalid("Unsupported relationship target")),
        };
        Ok((kind, self.required_text("entity_id")?))
    }

    fn validate(&mut self) -> CrmResult<()> {
        if !valid_id(&self.id) || self.created_at.len() > 128 {
            return Err(invalid("Invalid record identity or creation date"));
        }
        let schema = self.kind.schema();
        if self.fields.len() != schema.fields.len() {
            return Err(invalid("Unexpected record fields"));
        }
        for field in schema.fields {
            let value = self
                .fields
                .get_mut(field.name)
                .ok_or_else(|| invalid("Missing record field"))?;
            match (&field.value_type, &mut *value) {
                (ValueType::Text | ValueType::OptionalText, Scalar::Text(text))
                    if text.len() <= 1024 * 1024 && !text.contains('\0') => {}
                (ValueType::OptionalText, Scalar::Null) => {}
                (ValueType::Money, Scalar::Real(number)) if number.is_finite() => {}
                (ValueType::Money, Scalar::Integer(number)) => {
                    *value = Scalar::Real(*number as f64)
                }
                (ValueType::Percent, Scalar::Integer(number)) if (0..=100).contains(number) => {}
                (ValueType::Boolean, Scalar::Integer(0 | 1)) => {}
                _ => {
                    return Err(invalid(format!(
                        "Invalid {} field {}",
                        self.kind.name(),
                        field.name
                    )))
                }
            }
        }
        if self.kind == Kind::Tag
            && !self
                .text("color")
                .is_some_and(super::super::notes_tags::valid_tag_color)
        {
            return Err(invalid("Invalid tag color"));
        }
        if self.kind == Kind::Contact
            && !matches!(self.text("lifecycle"), Some("lead" | "customer"))
        {
            return Err(invalid("Unsupported contact lifecycle"));
        }
        if self.kind == Kind::Deal {
            if let Scalar::Real(value) = self.fields["value"] {
                validate_deal_value(Some(value))?;
            }
        }
        if self.kind == Kind::Activity {
            if let Some(value) = self.text("due_date") {
                normalize_activity_due(value).map_err(|_| invalid("Invalid activity due date"))?;
            }
        }
        if self.dependencies()?.iter().any(|(_, id)| !valid_id(id)) {
            return Err(invalid("Invalid relationship identifier"));
        }
        if self.kind == Kind::Quote {
            let data = self.text("quote").expect("Validated quote text above");
            let canonical = super::super::quotes::canonical_quote_data(data)
                .map_err(|_| invalid("Invalid quote in transfer package"))?;
            self.fields
                .insert("quote".to_string(), Scalar::Text(canonical));
        }
        Ok(())
    }
}

impl Package {
    pub fn validate(&mut self) -> CrmResult<()> {
        if self.format != FORMAT || self.version != VERSION {
            return Err(invalid("Unsupported transfer package version"));
        }
        if !valid_package_id(&self.package_id)
            || self.exported_at.len() > 64
            || chrono::DateTime::parse_from_rfc3339(&self.exported_at).is_err()
        {
            return Err(invalid("Invalid transfer package header"));
        }
        if self.records.len() > MAX_ROWS {
            return Err(invalid("Transfer package contains too many records"));
        }
        for row in &mut self.records {
            row.validate()?;
        }
        self.records
            .sort_unstable_by(|a, b| (&a.kind, &a.id).cmp(&(&b.kind, &b.id)));
        let mut ids = BTreeSet::new();
        let mut natural_keys = BTreeSet::new();
        let mut tag_names = BTreeSet::new();
        for row in &self.records {
            if !ids.insert((row.kind, row.id.as_str())) {
                return Err(invalid("Duplicate stable record identity"));
            }
            let key = row.natural_key();
            if !key.is_empty() && !natural_keys.insert((row.kind, key)) {
                return Err(invalid("Duplicate relationship in transfer package"));
            }
            if row.kind == Kind::Tag && !tag_names.insert(row.text("name")) {
                return Err(invalid("Duplicate tag name in transfer package"));
            }
        }
        for row in &self.records {
            for reference in row.dependencies()? {
                if !ids.contains(&reference) {
                    return Err(invalid("Transfer package refers to a missing record"));
                }
            }
        }
        Ok(())
    }
}

pub(super) fn valid_package_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|value| value.to_string() == id)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 512 && !id.chars().any(char::is_control)
}

pub(super) fn tag_link_id(row: &TransferRow) -> String {
    let mut digest = Sha256::new();
    for part in row.natural_key() {
        digest.update((part.len() as u64).to_le_bytes());
        digest.update(part.as_bytes());
    }
    format!("folder-tag:{:x}", digest.finalize())
}

pub(super) fn invalid(message: impl Into<String>) -> CrmError {
    CrmError::InvalidInput(message.into())
}

pub(super) fn limit(message: &str) -> CrmError {
    invalid(format!("folder_merge_limit: {message}"))
}

pub(super) fn invalid_package(message: impl std::fmt::Display) -> CrmError {
    invalid(format!("folder_merge_package_invalid: {message}"))
}
