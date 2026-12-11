/** See email-lint.mjs. */
export type EmailLintRule =
  | 'doctype' | 'html-lang' | 'meta-charset' | 'meta-viewport' | 'title' | 'tag-balance' | 'conditional-comment' | 'duplicate-id'
  | 'gmail-clip' | 'style-block-size' | 'css-unsupported' | 'img-alt' | 'img-width' | 'img-src' | 'link-href' | 'table-role'
  | 'table-attrs' | 'vml-button' | 'dark-meta' | 'dark-outlook' | 'dark-class' | 'bgcolor' | 'img-display' | 'vml-merge-label';
export interface EmailLintFinding { rule: EmailLintRule; severity: 'error' | 'warn'; message: string; at?: string }
export interface EmailLintResult { findings: EmailLintFinding[]; errors: number; warnings: number; bytes: number }
export declare const GMAIL_CLIP: number;
export declare const STYLE_BLOCK_MAX: number;
export declare const RULES: Record<EmailLintRule, string>;
export declare function classifyUrl(raw: unknown): 'ok' | 'http' | 'relative' | 'empty' | 'data' | 'unsafe';
export declare function lintEmail(html: string): EmailLintResult;
