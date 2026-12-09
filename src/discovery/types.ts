// Shapes returned by the discovery tools. Search hits and retrieved evidence are kept
// distinct: a hit says a document probably exists; only a retrieved passage is evidence.

export const SOURCE_FAMILIES = [
  'federal_register',
  'ecfr',
  'govinfo',
  'fsa_announcements',
  'fsa_dear_colleague_letters',
  'fsa_handbook',
  'fsa_technical_references',
  'fsa_application_processing',
  'irs_1098t',
  'bundled_snapshots',
] as const;
export type SourceFamily = (typeof SOURCE_FAMILIES)[number];

export const SOURCE_TYPES = [
  'proposed_rule',
  'final_rule',
  'notice',
  'codified_regulation',
  'statute_or_public_law',
  'handbook_guidance',
  'electronic_announcement',
  'dear_colleague_letter',
  'technical_reference',
  'schema',
  'irs_instructions',
  'irs_publication',
  'irs_web_page',
  'other_official',
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export interface SearchHit {
  source: SourceFamily;
  ref: string;
  title: string;
  publisher: string;
  official_url: string;
  source_type: SourceType;
  publication_date?: string;
  /** FSA: the date in the page address, usually the first posting, not the latest update. */
  url_date?: string;
  effective_date?: string;
  revision?: string;
  award_year?: string;
  tax_year?: string;
  citation?: string;
  snippet?: string;
  evidence_status: 'search_hit';
}

export interface Passage {
  pinpoint: string;
  excerpt: string;
}

export interface Attachment {
  title: string;
  official_url: string;
  format: string;
  passages_available: boolean;
  /** Ref of the indexed page text of this attachment, when it is indexed. */
  index_ref?: string;
}

export interface RetrievedDoc {
  source: SourceFamily;
  ref: string;
  title: string;
  publisher: string;
  official_url: string;
  source_type: SourceType;
  publication_date?: string;
  url_date?: string;
  effective_date?: string;
  revision?: string;
  as_of?: string;
  award_year?: string;
  tax_year?: string;
  citation?: string;
  retrieved_at: string;
  content_sha256: string;
  evidence_status: 'retrieved' | 'retrieved_no_matching_passage';
  passages: Passage[];
  related: { relation: string; source: SourceFamily; ref: string; title?: string; source_type?: SourceType; publication_date?: string }[];
  attachments: Attachment[];
  notes: string[];
}

export interface SearchFilters {
  terms: string[];
  award_year?: string;
  tax_year?: string;
  date_from?: string;
  date_to?: string;
  document_type?: SourceType;
  citation?: string;
  as_of?: string;
  limit: number;
}

export interface GetOptions {
  terms: string[];
  as_of?: string;
  max_passages: number;
}
