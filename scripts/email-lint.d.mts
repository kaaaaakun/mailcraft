/** See email-lint.mjs. */
export type EmailLintRule =
  | 'doctype' | 'html-lang' | 'meta-charset' | 'meta-viewport' | 'title' | 'tag-balance' | 'conditional-comment' | 'duplicate-id'
  | 'gmail-clip' | 'style-block-size' | 'css-unsupported' | 'unsafe-markup' | 'img-alt' | 'img-width' | 'img-src' | 'link-href' | 'table-role'
  | 'table-attrs' | 'vml-button' | 'dark-meta' | 'dark-outlook' | 'dark-class' | 'bgcolor' | 'img-display' | 'vml-merge-label';
export interface EmailLintFinding { rule: EmailLintRule; severity: 'error' | 'warn'; message: string; at?: string }
export interface EmailLintResult { findings: EmailLintFinding[]; errors: number; warnings: number; bytes: number }
export declare const GMAIL_CLIP: number;
export declare const STYLE_BLOCK_MAX: number;
/** Findings kept per rule and severity; the rest are summed up in one "… and N more" finding. */
export declare const MAX_FINDINGS_PER_RULE: number;
/** Whether a string contains a merge tag ({{x}}, *|X|*, %%x%%, {$x}, [[x]]); linear time. */
export declare function hasMergeTag(s: string): boolean;
export declare const RULES: Record<EmailLintRule, string>;
export declare function classifyUrl(raw: unknown): 'ok' | 'http' | 'relative' | 'empty' | 'data' | 'unsafe';
export declare function lintEmail(html: string): EmailLintResult;
/** Decode character references as a browser does in an attribute value (numeric, and the named ones that matter for URLs / CSS). */
export declare function decodeEntities(value: string): string;
