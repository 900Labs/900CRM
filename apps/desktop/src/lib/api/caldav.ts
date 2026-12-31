import { invoke } from '@tauri-apps/api/core';

export interface CaldavPublishCandidate {
  id: string;
  title: string;
  due_date: string;
}

interface CaldavPublication {
  activity: CaldavPublishCandidate;
  collectionUrl: string;
  username: string;
  password: string;
}

export interface CaldavPublishResult {
  status: 'published' | 'already_exists';
}

export function listCaldavPublishCandidates(query: string): Promise<CaldavPublishCandidate[]> {
  return invoke<CaldavPublishCandidate[]>('list_caldav_publish_candidates', { query: query.trim() || null });
}

export function publishActivityToCaldav(input: CaldavPublication): Promise<CaldavPublishResult> {
  return invoke<CaldavPublishResult>('publish_activity_to_caldav', {
    activity_id: input.activity.id,
    collection_url: input.collectionUrl,
    username: input.username,
    password: input.password,
    expected_title: input.activity.title,
    expected_due_date: input.activity.due_date,
    confirmed: true,
  });
}
