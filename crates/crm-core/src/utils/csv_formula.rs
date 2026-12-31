use std::borrow::Cow;
use std::collections::BTreeSet;
use std::io::{Read, Write};

use csv::{Reader, ReaderBuilder, StringRecord, Writer, WriterBuilder};

use crate::utils::errors::{CrmError, CrmResult};

const ESCAPE_COLUMN: &str = "__900crm_csv_formula_escaped_v1";

fn formula_like(value: &str) -> bool {
    value
        .chars()
        .find(|character| {
            matches!(character, '\t' | '\r' | '\n')
                || !(character.is_whitespace() || matches!(character, '\u{feff}' | '\u{200b}'))
        })
        .is_some_and(|character| {
            matches!(
                character,
                '=' | '+' | '-' | '@' | '\t' | '\r' | '\n' | '＝' | '＋' | '－' | '＠'
            )
        })
}

fn needs_escape(value: &str, numeric: bool) -> bool {
    formula_like(value) && !(numeric && value.parse::<f64>().is_ok_and(|number| number.is_finite()))
}

pub(super) fn write_spreadsheet_row<W: Write>(
    writer: &mut Writer<W>,
    cells: &[&str],
) -> csv::Result<()> {
    writer.write_record(cells.iter().map(|value| {
        if formula_like(value) {
            Cow::Owned(format!("'{value}").into_bytes())
        } else {
            Cow::Borrowed(value.as_bytes())
        }
    }))
}

pub(super) fn write_reimportable_csv<W, H, I, Row, Cell>(
    writer: W,
    headers: &[H],
    rows: I,
    numeric_columns: &[usize],
) -> CrmResult<()>
where
    W: Write,
    H: AsRef<str>,
    I: Iterator<Item = Row> + Clone,
    Row: AsRef<[Cell]>,
    Cell: AsRef<str>,
{
    let escape =
        |column: usize, value: &str| needs_escape(value, numeric_columns.contains(&column));
    // Keep clean exports byte-compatible. The protected column is needed only
    // when at least one cell received an apostrophe from this writer.
    let protected = rows.clone().any(|row| {
        row.as_ref()
            .iter()
            .enumerate()
            .any(|(column, value)| escape(column, value.as_ref()))
    });
    let mut writer = WriterBuilder::new().has_headers(false).from_writer(writer);
    writer.write_record(
        headers
            .iter()
            .map(AsRef::as_ref)
            .chain(protected.then_some(ESCAPE_COLUMN)),
    )?;

    for row in rows {
        let mut positions = Vec::new();
        let mut output = row
            .as_ref()
            .iter()
            .enumerate()
            .map(|(column, cell)| {
                let value = cell.as_ref();
                if protected && escape(column, value) {
                    positions.push(column.to_string());
                    Cow::Owned(format!("'{value}").into_bytes())
                } else {
                    Cow::Borrowed(value.as_bytes())
                }
            })
            .collect::<Vec<_>>();
        if protected {
            output.push(Cow::Owned(positions.join(":").into_bytes()));
        }
        writer.write_record(output)?;
    }
    writer.flush()?;
    Ok(())
}

pub(super) struct CsvImportReader<R> {
    reader: Reader<R>,
    headers: StringRecord,
    protected: bool,
}

impl<R: Read> CsvImportReader<R> {
    pub(super) fn new(reader: R) -> CrmResult<Self> {
        let mut reader = ReaderBuilder::new().flexible(true).from_reader(reader);
        let source_headers = reader.headers()?;
        let metadata = source_headers.iter().next_back().and_then(|header| {
            if header == ESCAPE_COLUMN {
                Some("")
            } else {
                header.strip_prefix(ESCAPE_COLUMN)?.strip_prefix(':')
            }
        });
        let headers = if let Some(metadata) = metadata {
            decode_cells(source_headers, source_headers.len() - 1, metadata)?
        } else {
            let mut headers = source_headers.clone();
            headers.trim();
            headers
        };
        let protected = metadata.is_some();
        Ok(Self {
            reader,
            headers,
            protected,
        })
    }

    pub(super) fn headers(&self) -> &StringRecord {
        &self.headers
    }

    pub(super) fn records(&mut self) -> impl Iterator<Item = CrmResult<StringRecord>> + '_ {
        let field_count = self.headers.len();
        let protected = self.protected;
        self.reader.records().map(move |record| {
            let mut record = record?;
            if protected {
                if record.len() != field_count + 1 {
                    return Err(invalid_metadata());
                }
                return decode_cells(&record, field_count, &record[field_count]);
            }
            record.trim();
            Ok(record)
        })
    }
}

fn invalid_metadata() -> CrmError {
    CrmError::Csv("Invalid 900CRM CSV formula escape metadata".into())
}

fn decode_cells(
    record: &StringRecord,
    field_count: usize,
    metadata: &str,
) -> CrmResult<StringRecord> {
    let mut escaped = BTreeSet::new();
    if !metadata.is_empty() {
        for field in metadata.split(':') {
            if !field.bytes().all(|byte| byte.is_ascii_digit()) {
                return Err(invalid_metadata());
            }
            let column = field.parse::<usize>().map_err(|_| invalid_metadata())?;
            if column >= field_count || !escaped.insert(column) {
                return Err(invalid_metadata());
            }
        }
    }
    let mut decoded = StringRecord::new();
    for (column, field) in record.iter().take(field_count).enumerate() {
        let value = if escaped.contains(&column) {
            field
                .strip_prefix('\'')
                .filter(|value| formula_like(value))
                .ok_or_else(invalid_metadata)?
        } else {
            field
        };
        decoded.push_field(value);
    }
    Ok(decoded)
}
