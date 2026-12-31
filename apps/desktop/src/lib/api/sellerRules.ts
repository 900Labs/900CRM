import { invoke } from '@tauri-apps/api/core';

export const sellerRules = [
  'stale_deal', 'won_deal', 'import_duplicate', 'lead_waiting', 'closing_soon',
] as const;
export type SellerRule = typeof sellerRules[number];

export interface SellerRuleDraft {
  id: string;
  rule: SellerRule;
  display_name: string;
  related_name: string | null;
  due_date: string;
  contact_id: string | null;
  related_contact_id: string | null;
  deal_id: string | null;
}

export const getSellerRules = () => invoke<SellerRule[]>('get_seller_rules');
export const saveSellerRules = (enabled: SellerRule[]) =>
  invoke<SellerRule[]>('save_seller_rules', { enabled });
export const listSellerRuleDrafts = () => invoke<SellerRuleDraft[]>('list_seller_rule_drafts');
export const confirmSellerRuleDraft = (id: string, title: string) =>
  invoke<string>('confirm_seller_rule_draft', { id, title });
