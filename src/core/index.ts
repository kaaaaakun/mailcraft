/**
 * `mailcraft/core`: everything that works without a screen (ROADMAP 7-2), for servers, batch jobs and workers. Export a
 * stored design to HTML and plain text, check and repair it, run the pre-send checks, and list the usable blocks.
 * No DOM, no Node built-ins, nothing registered by loading it. What it promises: docs/requirements/headless-core.md.
 *
 *   import { renderHtml, renderPlainText, validateDesign } from 'mailcraft/core';
 *
 * Every export is also in `mailcraft`, which brings the editor with it.
 */
export { renderHtml, renderHtmlWithReport, GMAIL_CLIP_BYTES } from './render.js';
export type { RenderOptions, RenderReport, RenderWarning } from './render.js';
export { renderPlainText } from './render/plaintext.js';
export type { PlainTextOptions } from './render/plaintext.js';
export { validateDesign, normalizeDesign, getBlockTypes } from './validate.js';
export type { ValidationError, ValidationResult } from './validate.js';
export { auditDesign, countAuditIssues, AUDIT_CODES, AUDIT_LIMITS } from './audit.js';
export type { AuditIssue, AuditOptions, AuditSeverity, AuditCode } from './audit.js';
export { getBlockList } from './block-list.js';
export type { BlockListItem, BlockListOptions } from './block-list.js';
export { defineBlocks } from './blocks/custom.js';
export type { CustomBlockDefinition, AttributeSpec, ScalarAttributeSpec, ListAttributeSpec, TableAttributeSpec, ListItem, Attrs, CustomPanelField, CustomScalarField, CustomListField, CustomTableField, CustomPanelSection, SafeHtml, CustomRenderCtx, CustomPlainTextCtx, CustomAuditCtx, BoxOptions, ButtonOptions, ImageOptions, DefineBlocksOptions } from './blocks/custom.js';
export type { BlockRegistry, CompiledBlock, IconShape } from './blocks/custom-types.js';
export type { LocalizedText } from './localize.js';
export type { DisplayCondition } from './conditions.js';
export type { MergeTag, MergeTagsInput, MergeTagSyntax } from './merge-tags.js';
export type { SpecialLink } from './special-links.js';
export type * from './types.js';
