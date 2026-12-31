/**
 * src/lib/api/importExport.ts - Tauri IPC wrappers for import/export commands.
 */

import { invoke } from '@tauri-apps/api/core';

export type ImportEntity =
  | 'contacts'
  | 'deals'
  | 'activities'
  | 'organizations'
  | 'notes'
  | 'tag_definitions'
  | 'custom_field_definitions'
  | 'tag_links';
export type ExportEntity =
  | ImportEntity
  | 'audit_log'
  | 'proposed_actions'
  | 'external_clients'
  | 'external_client_permissions';
export type ImportExportEntity = ImportEntity;
export type ImportPreflightEntity = ImportEntity;
export type ImportFormat = 'csv' | 'json';
export type ExportFormat = 'csv' | 'json';
export type CustomFieldImportTargetField = `custom:${string}`;
export type ContactImportTargetField =
  | 'first_name'
  | 'last_name'
  | 'org_name'
  | 'email'
  | 'phone'
  | 'address'
  | 'city'
  | 'country'
  | 'notes'
  | 'contact_type'
  | 'lifecycle'
  | 'owner'
  | CustomFieldImportTargetField;
export type OrganizationImportTargetField =
  | 'name'
  | 'email'
  | 'phone'
  | 'website'
  | 'address_line1'
  | 'address_line2'
  | 'city'
  | 'region'
  | 'country'
  | 'postal_code'
  | 'description'
  | CustomFieldImportTargetField;
export type DealImportTargetField =
  | 'title'
  | 'value'
  | 'currency'
  | 'stage'
  | 'expected_close'
  | 'notes'
  | CustomFieldImportTargetField;
export type ActivityImportTargetField =
  | 'activity_type'
  | 'title'
  | 'description'
  | 'due_date'
  | 'completed'
  | 'contact_id'
  | 'deal_id'
  | CustomFieldImportTargetField;
export type NoteImportTargetField =
  | 'entity_type'
  | 'entity_id'
  | 'content';
export type TagDefinitionImportTargetField = 'name' | 'color';
export type CustomFieldDefinitionImportTargetField =
  | 'entity_type'
  | 'field_name'
  | 'field_type'
  | 'field_options'
  | 'sort_order';
export type TagLinkImportTargetField = 'entity_type' | 'entity_id' | 'tag_id';
export type ImportTargetField =
  | ContactImportTargetField
  | DealImportTargetField
  | ActivityImportTargetField
  | OrganizationImportTargetField
  | NoteImportTargetField
  | TagDefinitionImportTargetField
  | CustomFieldDefinitionImportTargetField
  | TagLinkImportTargetField;
export type ImportColumnMapping<TTarget extends string = ImportTargetField> = Record<
  string,
  TTarget | null
>;

export interface ImportResult {
  created: number;
  merged?: number;
  skipped: number;
  errors: string[];
  rollback_plan?: ImportRollbackPlan | null;
}

export interface ImportOptions {
  mergeDuplicates?: boolean;
}

export type ImportRollbackOperation = 'created' | 'merged';

export interface ContactImportRollbackSnapshot {
  contact_type: string;
  first_name: string;
  last_name: string;
  org_name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  org_id?: string | null;
  organization_id?: string | null;
  notes: string;
  updated_at: string;
  custom_fields?: Record<string, string>;
}

export interface DealImportRollbackSnapshot {
  title: string;
  value: number;
  currency: string;
  stage: string;
  probability: number;
  expected_close?: string | null;
  contact_id?: string | null;
  organization_id?: string | null;
  notes: string;
  updated_at: string;
  custom_fields?: Record<string, string>;
}

export interface ActivityImportRollbackSnapshot {
  activity_type: string;
  title: string;
  description: string;
  due_date?: string | null;
  completed: boolean;
  contact_id?: string | null;
  deal_id?: string | null;
  updated_at: string;
  custom_fields?: Record<string, string>;
}

export interface OrganizationImportRollbackSnapshot {
  name: string;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  postal_code?: string | null;
  source?: string | null;
  description?: string | null;
  updated_at: string;
  custom_fields?: Record<string, string>;
}

export interface NoteImportRollbackSnapshot {
  entity_type: 'contact' | 'organization' | 'deal' | 'activity';
  entity_id: string;
  content: string;
  updated_at: string;
}

export interface TagDefinitionImportRollbackSnapshot {
  name: string;
  color: string;
  updated_at: string;
}

export interface CustomFieldDefinitionImportRollbackSnapshot {
  entity_type: 'contact' | 'organization' | 'deal' | 'activity';
  field_name: string;
  field_type: 'text' | 'number' | 'date' | 'boolean' | 'select';
  field_options?: string | null;
  sort_order: number;
  created_at: string;
}

export interface TagLinkImportRollbackSnapshot {
  link_id: string;
  entity_type: 'contact' | 'organization' | 'deal' | 'activity';
  entity_id: string;
  tag_id: string;
  created_at: string;
}

export type ImportRollbackAction =
  | {
      entity_type: 'contact';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: ContactImportRollbackSnapshot | null;
      post_import: ContactImportRollbackSnapshot;
    }
  | {
      entity_type: 'deal';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: DealImportRollbackSnapshot | null;
      post_import: DealImportRollbackSnapshot;
    }
  | {
      entity_type: 'activity';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: ActivityImportRollbackSnapshot | null;
      post_import: ActivityImportRollbackSnapshot;
    }
  | {
      entity_type: 'organization';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: OrganizationImportRollbackSnapshot | null;
      post_import: OrganizationImportRollbackSnapshot;
    }
  | {
      entity_type: 'note';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: NoteImportRollbackSnapshot | null;
      post_import: NoteImportRollbackSnapshot;
    }
  | {
      entity_type: 'tag_definition';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: TagDefinitionImportRollbackSnapshot | null;
      post_import: TagDefinitionImportRollbackSnapshot;
    }
  | {
      entity_type: 'custom_field_definition';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: CustomFieldDefinitionImportRollbackSnapshot | null;
      post_import: CustomFieldDefinitionImportRollbackSnapshot;
    }
  | {
      entity_type: 'tag_link';
      row_number: number;
      entity_id: string;
      operation: ImportRollbackOperation;
      changed_fields: string[];
      before_import?: TagLinkImportRollbackSnapshot | null;
      post_import: TagLinkImportRollbackSnapshot;
    };

export interface ImportRollbackPlan {
  token: string;
  actions: ImportRollbackAction[];
}

export interface ImportRollbackRowError {
  entity_type: 'contact' | 'deal' | 'activity' | 'organization' | 'note' | 'tag' | 'tag_link';
  entity_id: string;
  row_number: number;
  code: string;
  message: string;
}

export interface ImportRollbackResult {
  token: string;
  rolled_back: number;
  skipped: number;
  errors: ImportRollbackRowError[];
}

export interface LocalBackupMetadata {
  backup_format_version: number;
  created_at: string;
  app_version: string;
  schema_version: number;
  device_id: string;
  database_file: string;
}

export interface LocalBackup {
  backup_dir: string;
  database_path: string;
  metadata_path: string;
  metadata: LocalBackupMetadata;
}

export interface ImportWithBackupResult {
  import: ImportResult;
  backup: LocalBackup;
  backup_grant_id: string;
}

export interface ImportPreflightReport {
  entity_type: ImportPreflightEntity;
  total_rows: number;
  duplicate_warning_count: number;
  warnings: ImportDuplicateWarning[];
  validation_errors?: string[];
}

export interface ImportDuplicateWarning {
  entity_type: ImportPreflightEntity;
  row_number: number;
  match_type: 'email' | 'phone' | 'name' | 'title';
  csv_value: string;
  existing_entity_type: 'contact' | 'deal' | 'organization';
  existing_entity_id: string;
  existing_display_label: string;
  reason: string;
}

export interface JsonImportPreview {
  total_rows: number;
  headers: string[];
  rows: JsonImportPreviewRow[];
}

export interface JsonImportPreviewRow {
  row_number: number;
  values: Record<string, string>;
}

const importCommands: Record<ImportFormat, Record<ImportExportEntity, string>> = {
  csv: {
    contacts: 'import_contacts_csv',
    deals: 'import_deals_csv',
    activities: 'import_activities_csv',
    organizations: 'import_organizations_csv',
    notes: 'import_notes_csv',
    tag_definitions: 'import_tag_definitions_csv',
    custom_field_definitions: 'import_custom_field_definitions_csv',
    tag_links: 'import_tag_links_csv',
  },
  json: {
    contacts: 'import_contacts_json',
    deals: 'import_deals_json',
    activities: 'import_activities_json',
    organizations: 'import_organizations_json',
    notes: 'import_notes_json',
    tag_definitions: 'import_tag_definitions_json',
    custom_field_definitions: 'import_custom_field_definitions_json',
    tag_links: 'import_tag_links_json',
  },
};

const exportCommands: Record<ExportFormat, Record<ExportEntity, string>> = {
  csv: {
    contacts: 'export_contacts_csv',
    deals: 'export_deals_csv',
    activities: 'export_activities_csv',
    organizations: 'export_organizations_csv',
    notes: 'export_notes_csv',
    tag_definitions: 'export_tag_definitions_csv',
    custom_field_definitions: 'export_custom_field_definitions_csv',
    tag_links: 'export_tag_links_csv',
    audit_log: 'export_audit_log_csv',
    proposed_actions: 'export_proposed_actions_csv',
    external_clients: 'export_external_clients_csv',
    external_client_permissions: 'export_external_client_permissions_csv',
  },
  json: {
    contacts: 'export_contacts_json',
    deals: 'export_deals_json',
    activities: 'export_activities_json',
    organizations: 'export_organizations_json',
    notes: 'export_notes_json',
    tag_definitions: 'export_tag_definitions_json',
    custom_field_definitions: 'export_custom_field_definitions_json',
    tag_links: 'export_tag_links_json',
    audit_log: 'export_audit_log_json',
    proposed_actions: 'export_proposed_actions_json',
    external_clients: 'export_external_clients_json',
    external_client_permissions: 'export_external_client_permissions_json',
  },
};

const preflightCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'preflight_contacts_csv_import',
  deals: 'preflight_deals_csv_import',
  activities: 'preflight_activities_csv_import',
  organizations: 'preflight_organizations_csv_import',
  notes: 'preflight_notes_csv_import',
  tag_definitions: 'preflight_tag_definitions_csv_import',
  custom_field_definitions: 'preflight_custom_field_definitions_csv_import',
  tag_links: 'preflight_tag_links_csv_import',
};

const preflightJsonCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'preflight_contacts_json_import',
  deals: 'preflight_deals_json_import',
  activities: 'preflight_activities_json_import',
  organizations: 'preflight_organizations_json_import',
  notes: 'preflight_notes_json_import',
  tag_definitions: 'preflight_tag_definitions_json_import',
  custom_field_definitions: 'preflight_custom_field_definitions_json_import',
  tag_links: 'preflight_tag_links_json_import',
};

const previewJsonCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'preview_contacts_json_import',
  deals: 'preview_deals_json_import',
  activities: 'preview_activities_json_import',
  organizations: 'preview_organizations_json_import',
  notes: 'preview_notes_json_import',
  tag_definitions: 'preview_tag_definitions_json_import',
  custom_field_definitions: 'preview_custom_field_definitions_json_import',
  tag_links: 'preview_tag_links_json_import',
};

const importWithMappingCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'import_contacts_csv_with_mapping',
  deals: 'import_deals_csv_with_mapping',
  activities: 'import_activities_csv_with_mapping',
  organizations: 'import_organizations_csv_with_mapping',
  notes: 'import_notes_csv_with_mapping',
  tag_definitions: 'import_tag_definitions_csv_with_mapping',
  custom_field_definitions: 'import_custom_field_definitions_csv_with_mapping',
  tag_links: 'import_tag_links_csv_with_mapping',
};

const preflightWithMappingCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'preflight_contacts_csv_import_with_mapping',
  deals: 'preflight_deals_csv_import_with_mapping',
  activities: 'preflight_activities_csv_import_with_mapping',
  organizations: 'preflight_organizations_csv_import_with_mapping',
  notes: 'preflight_notes_csv_import_with_mapping',
  tag_definitions: 'preflight_tag_definitions_csv_import_with_mapping',
  custom_field_definitions: 'preflight_custom_field_definitions_csv_import_with_mapping',
  tag_links: 'preflight_tag_links_csv_import_with_mapping',
};

const importJsonWithMappingCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'import_contacts_json_with_mapping',
  deals: 'import_deals_json_with_mapping',
  activities: 'import_activities_json_with_mapping',
  organizations: 'import_organizations_json_with_mapping',
  notes: 'import_notes_json_with_mapping',
  tag_definitions: 'import_tag_definitions_json_with_mapping',
  custom_field_definitions: 'import_custom_field_definitions_json_with_mapping',
  tag_links: 'import_tag_links_json_with_mapping',
};

const preflightJsonWithMappingCommands: Record<ImportPreflightEntity, string> = {
  contacts: 'preflight_contacts_json_import_with_mapping',
  deals: 'preflight_deals_json_import_with_mapping',
  activities: 'preflight_activities_json_import_with_mapping',
  organizations: 'preflight_organizations_json_import_with_mapping',
  notes: 'preflight_notes_json_import_with_mapping',
  tag_definitions: 'preflight_tag_definitions_json_import_with_mapping',
  custom_field_definitions: 'preflight_custom_field_definitions_json_import_with_mapping',
  tag_links: 'preflight_tag_links_json_import_with_mapping',
};

function importOptionArgs(options?: ImportOptions) {
  return options?.mergeDuplicates === undefined
    ? {}
    : { merge_duplicates: options.mergeDuplicates };
}

function grantArgs(grantId: string, options?: ImportOptions) {
  return { grant_id: grantId, ...importOptionArgs(options) };
}

function grantAndMappingArgs<TTarget extends string>(
  grantId: string,
  mapping: ImportColumnMapping<TTarget>,
  options?: ImportOptions,
) {
  return { grant_id: grantId, mapping, ...importOptionArgs(options) };
}

export async function importContactsCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.csv.contacts, grantArgs(grantId, options));
}

export async function importContactsJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.json.contacts, grantArgs(grantId, options));
}

export async function exportContactsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.contacts, grantArgs(grantId));
}

export async function exportContactsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.contacts, grantArgs(grantId));
}

export async function preflightContactsCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands.contacts, grantArgs(grantId));
}

export async function preflightContactsJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands.contacts, grantArgs(grantId));
}

export async function previewContactsJsonImport(
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.contacts, grantArgs(grantId));
}

export async function rollbackCompletedImport(
  rollbackPlan: ImportRollbackPlan,
): Promise<ImportRollbackResult> {
  return invoke<ImportRollbackResult>('rollback_completed_import', {
    rollback_plan: rollbackPlan,
  });
}

export async function importContactsCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ContactImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.contacts,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importContactsJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ContactImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.contacts,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightContactsCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ContactImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.contacts,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightContactsJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ContactImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.contacts,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importDealsCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.csv.deals, grantArgs(grantId, options));
}

export async function importDealsJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.json.deals, grantArgs(grantId, options));
}

export async function exportDealsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.deals, grantArgs(grantId));
}

export async function exportDealsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.deals, grantArgs(grantId));
}

export async function preflightDealsCsvImport(grantId: string): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands.deals, grantArgs(grantId));
}

export async function preflightDealsJsonImport(grantId: string): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands.deals, grantArgs(grantId));
}

export async function previewDealsJsonImport(grantId: string): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.deals, grantArgs(grantId));
}

export async function importDealsCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<DealImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.deals,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importDealsJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<DealImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.deals,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightDealsCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<DealImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.deals,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightDealsJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<DealImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.deals,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importActivitiesCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.csv.activities, grantArgs(grantId, options));
}

export async function importActivitiesJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.json.activities, grantArgs(grantId, options));
}

export async function exportActivitiesCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.activities, grantArgs(grantId));
}

export async function exportActivitiesJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.activities, grantArgs(grantId));
}

export async function preflightActivitiesCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands.activities, grantArgs(grantId));
}

export async function preflightActivitiesJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands.activities, grantArgs(grantId));
}

export async function previewActivitiesJsonImport(
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.activities, grantArgs(grantId));
}

export async function importActivitiesCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ActivityImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.activities,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importActivitiesJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ActivityImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.activities,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightActivitiesCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ActivityImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.activities,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightActivitiesJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<ActivityImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.activities,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importNotesCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.csv.notes, grantArgs(grantId, options));
}

export async function importNotesJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.json.notes, grantArgs(grantId, options));
}

export async function exportNotesCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.notes, grantArgs(grantId));
}

export async function exportNotesJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.notes, grantArgs(grantId));
}

export async function preflightNotesCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands.notes, grantArgs(grantId));
}

export async function preflightNotesJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands.notes, grantArgs(grantId));
}

export async function previewNotesJsonImport(
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.notes, grantArgs(grantId));
}

export async function importNotesCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<NoteImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.notes,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importNotesJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<NoteImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.notes,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightNotesCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<NoteImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.notes,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightNotesJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<NoteImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.notes,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importTagDefinitionsCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.csv.tag_definitions,
    grantArgs(grantId, options),
  );
}

export async function importTagDefinitionsJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.json.tag_definitions,
    grantArgs(grantId, options),
  );
}

export async function exportTagDefinitionsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.tag_definitions, grantArgs(grantId));
}

export async function exportTagDefinitionsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.tag_definitions, grantArgs(grantId));
}

export async function preflightTagDefinitionsCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightCommands.tag_definitions,
    grantArgs(grantId),
  );
}

export async function preflightTagDefinitionsJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonCommands.tag_definitions,
    grantArgs(grantId),
  );
}

export async function previewTagDefinitionsJsonImport(
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.tag_definitions, grantArgs(grantId));
}

export async function importTagDefinitionsCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagDefinitionImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.tag_definitions,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importTagDefinitionsJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagDefinitionImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.tag_definitions,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightTagDefinitionsCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagDefinitionImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.tag_definitions,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightTagDefinitionsJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagDefinitionImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.tag_definitions,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importCustomFieldDefinitionsCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.csv.custom_field_definitions,
    grantArgs(grantId, options),
  );
}

export async function importCustomFieldDefinitionsJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.json.custom_field_definitions,
    grantArgs(grantId, options),
  );
}

export async function exportCustomFieldDefinitionsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.custom_field_definitions, grantArgs(grantId));
}

export async function exportCustomFieldDefinitionsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.custom_field_definitions, grantArgs(grantId));
}

export async function preflightCustomFieldDefinitionsCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightCommands.custom_field_definitions,
    grantArgs(grantId),
  );
}

export async function preflightCustomFieldDefinitionsJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonCommands.custom_field_definitions,
    grantArgs(grantId),
  );
}

export async function previewCustomFieldDefinitionsJsonImport(
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(
    previewJsonCommands.custom_field_definitions,
    grantArgs(grantId),
  );
}

export async function importCustomFieldDefinitionsCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<CustomFieldDefinitionImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.custom_field_definitions,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importCustomFieldDefinitionsJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<CustomFieldDefinitionImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.custom_field_definitions,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightCustomFieldDefinitionsCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<CustomFieldDefinitionImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.custom_field_definitions,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightCustomFieldDefinitionsJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<CustomFieldDefinitionImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.custom_field_definitions,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importTagLinksCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.csv.tag_links,
    grantArgs(grantId, options),
  );
}

export async function importTagLinksJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.json.tag_links,
    grantArgs(grantId, options),
  );
}

export async function exportTagLinksCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.tag_links, grantArgs(grantId));
}

export async function exportTagLinksJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.tag_links, grantArgs(grantId));
}

export async function preflightTagLinksCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands.tag_links, grantArgs(grantId));
}

export async function preflightTagLinksJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands.tag_links, grantArgs(grantId));
}

export async function previewTagLinksJsonImport(grantId: string): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.tag_links, grantArgs(grantId));
}

export async function importTagLinksCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagLinkImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.tag_links,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importTagLinksJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagLinkImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.tag_links,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightTagLinksCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagLinkImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.tag_links,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightTagLinksJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<TagLinkImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.tag_links,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importOrganizationsCsv(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.csv.organizations, grantArgs(grantId, options));
}

export async function importOrganizationsJson(
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(importCommands.json.organizations, grantArgs(grantId, options));
}

export async function exportOrganizationsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.organizations, grantArgs(grantId));
}

export async function exportOrganizationsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.organizations, grantArgs(grantId));
}

export async function preflightOrganizationsCsvImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands.organizations, grantArgs(grantId));
}

export async function preflightOrganizationsJsonImport(
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands.organizations, grantArgs(grantId));
}

export async function previewOrganizationsJsonImport(
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands.organizations, grantArgs(grantId));
}

export async function importOrganizationsCsvWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<OrganizationImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands.organizations,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importOrganizationsJsonWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<OrganizationImportTargetField>,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands.organizations,
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightOrganizationsCsvImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<OrganizationImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands.organizations,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightOrganizationsJsonImportWithMapping(
  grantId: string,
  mapping: ImportColumnMapping<OrganizationImportTargetField>,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands.organizations,
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function importCsv(
  entity: ImportExportEntity,
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.csv[entity],
    grantArgs(grantId, options),
  );
}

export async function importJson(
  entity: ImportExportEntity,
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands.json[entity],
    grantArgs(grantId, options),
  );
}

export async function importData(
  entity: ImportExportEntity,
  format: ImportFormat,
  grantId: string,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importCommands[format][entity],
    grantArgs(grantId, options),
  );
}

export async function exportAuditLogCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.audit_log, grantArgs(grantId));
}

export async function exportAuditLogJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.audit_log, grantArgs(grantId));
}

export async function exportProposedActionsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.proposed_actions, grantArgs(grantId));
}

export async function exportProposedActionsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.proposed_actions, grantArgs(grantId));
}

export async function exportExternalClientsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.external_clients, grantArgs(grantId));
}

export async function exportExternalClientsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.external_clients, grantArgs(grantId));
}

export async function exportExternalClientPermissionsCsv(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv.external_client_permissions, grantArgs(grantId));
}

export async function exportExternalClientPermissionsJson(grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json.external_client_permissions, grantArgs(grantId));
}

export async function exportCsv(entity: ExportEntity, grantId: string): Promise<number> {
  return invoke<number>(exportCommands.csv[entity], grantArgs(grantId));
}

export async function exportJson(entity: ExportEntity, grantId: string): Promise<number> {
  return invoke<number>(exportCommands.json[entity], grantArgs(grantId));
}

export async function exportData(
  entity: ExportEntity,
  format: ExportFormat,
  grantId: string,
): Promise<number> {
  return invoke<number>(exportCommands[format][entity], grantArgs(grantId));
}

export async function preflightCsv(
  entity: ImportPreflightEntity,
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightCommands[entity], grantArgs(grantId));
}

export async function preflightJson(
  entity: ImportPreflightEntity,
  grantId: string,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(preflightJsonCommands[entity], grantArgs(grantId));
}

export async function previewJson(
  entity: ImportPreflightEntity,
  grantId: string,
): Promise<JsonImportPreview> {
  return invoke<JsonImportPreview>(previewJsonCommands[entity], grantArgs(grantId));
}

export async function importCsvWithMapping(
  entity: ImportPreflightEntity,
  grantId: string,
  mapping: ImportColumnMapping,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importWithMappingCommands[entity],
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function importJsonWithMapping(
  entity: ImportPreflightEntity,
  grantId: string,
  mapping: ImportColumnMapping,
  options?: ImportOptions,
): Promise<ImportWithBackupResult> {
  return invoke<ImportWithBackupResult>(
    importJsonWithMappingCommands[entity],
    grantAndMappingArgs(grantId, mapping, options),
  );
}

export async function preflightCsvWithMapping(
  entity: ImportPreflightEntity,
  grantId: string,
  mapping: ImportColumnMapping,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightWithMappingCommands[entity],
    grantAndMappingArgs(grantId, mapping),
  );
}

export async function preflightJsonWithMapping(
  entity: ImportPreflightEntity,
  grantId: string,
  mapping: ImportColumnMapping,
): Promise<ImportPreflightReport> {
  return invoke<ImportPreflightReport>(
    preflightJsonWithMappingCommands[entity],
    grantAndMappingArgs(grantId, mapping),
  );
}
