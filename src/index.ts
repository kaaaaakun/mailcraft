export { createEditor } from './editor/editor.js';
export type { EditorOptions, EditorInstance, EditorLiveOptions } from './editor/editor.js';
export type { EditorTemplate, EditorTemplatesOption, LocalizedString } from './editor/gallery.js';
export type { EditorPattern } from './editor/patterns.js';
export type { EditorHistory } from './editor/history.js';
export type { HistoryLabel } from './core/store.js';
export { defaultTheme, darkTheme } from './editor/theme.js';
export type { MailcraftTheme } from './editor/theme.js';
export { locales, createI18n } from './i18n/index.js';
export type { Messages, MessageKey, I18n } from './i18n/index.js';
export { renderHtml, renderHtmlWithReport, GMAIL_CLIP_BYTES } from './core/render.js';
export type { RenderOptions, RenderReport, RenderWarning } from './core/render.js';
export { renderPlainText } from './core/render/plaintext.js';
export type { PlainTextOptions } from './core/render/plaintext.js';
export { validateDesign, normalizeDesign } from './core/validate.js';
export type { ValidationError, ValidationResult } from './core/validate.js';
export { sanitizeHtml } from './core/sanitize-html.js';
export type { SanitizeProfile } from './core/sanitize-html.js';
export { designJsonSchema, getDesignJsonSchema } from './core/schema.js';
export { createDesign, createBlock, createRow } from './core/defaults.js';
/** Custom blocks (Phase 3): `defineBlocks([...])` -> pass as `blocks` to createEditor / renderHtml / renderPlainText / auditDesign. */
export { defineBlocks, normalizeCustomBlock, parseIcon } from './core/blocks/custom.js';
export type { CustomBlockDefinition, AttributeSpec, ScalarAttributeSpec, ListAttributeSpec, ListItem, Attrs, CustomPanelField, CustomScalarField, CustomListField, CustomPanelSection, SafeHtml, CustomRenderCtx, CustomPlainTextCtx, CustomAuditCtx, BoxOptions, ButtonOptions, ImageOptions, DefineBlocksOptions } from './core/blocks/custom.js';
export type { BlockRegistry, CompiledBlock, IconShape } from './core/blocks/custom-types.js';
export { pickText } from './core/localize.js';
export type { LocalizedText } from './core/localize.js';
export { getBlockTypes } from './core/validate.js';
// The sample is built from a starter template; the full template registry is the `mailcraft/templates` entry.
export { createSampleDesign } from './templates/sample.js';
export type * from './core/types.js';
export { defaultLayout } from './editor/layout.js';
export type { MailcraftLayout, MailcraftLayoutInput, LayoutMode, ResolvedLayout } from './editor/layout.js';
/** @experimental Brand theme helpers and types; the API is under discussion in issue #4 and may change. */
export { deriveTheme, mergeThemeInput } from './editor/theme.js';
export type { BrandColors, BrandPalette, BrandTones, ResolvedTheme, ThemeWarning } from './editor/theme.js';
export { checkContrast, parseColor, normalizeColor } from './editor/color.js';
export type { ContrastResult } from './editor/color.js';
export { mailcraft, createMailcraft, init, startFrame, MailcraftError } from './embed/index.js';
export type * from './embed/index.js';
/** Pre-send checklist (roadmap 2-4). */
export { resolveMergeTags, mergeTagPattern, applyMergeTagSamples } from './core/merge-tags.js';
export type { MergeTag, MergeTagsInput, MergeTagSyntax, ResolvedMergeTag } from './core/merge-tags.js';
export { auditDesign, countAuditIssues, AUDIT_CODES, AUDIT_LIMITS } from './core/audit.js';
export type { AuditIssue, AuditOptions, AuditSeverity, AuditCode } from './core/audit.js';
export type { EditorAuditOptions } from './editor/checks.js';
/** Media Library (image storage adapter, roadmap 5-1). */
export { createMemoryMediaAdapter, MediaError, MEDIA_ERROR_CODES, sanitizeAsset } from './editor/media.js';
export type { MediaAdapter, MediaAsset, MediaListParams, MediaListResult, MediaUploadOptions, MediaErrorCode, MemoryMediaOptions } from './editor/media.js';
export { createMemorySectionsAdapter, SectionError, SECTION_ERROR_CODES, SECTION_LIMITS, sanitizeSection, cloneSectionRows } from './editor/sections.js';
export { SendTestError, SEND_TEST_ERROR_CODES, SEND_TEST_LIMITS } from './editor/send-test.js';
export type { SendTestOptions, SendTestRequest, SendTestErrorCode } from './editor/send-test.js';
export type { SectionsAdapter, SavedSection, SectionDraft, SectionsListParams, SectionsListResult, SectionErrorCode, MemorySectionsOptions } from './editor/sections.js';
export { createHttpMediaAdapter, MEDIA_PROTOCOL } from './editor/media-http.js';
export type { HttpMediaOptions } from './editor/media-http.js';
export { sanitizeSelection } from './editor/select-image.js';
export type { ImageSelection, SelectImageContext, SelectImageHook } from './editor/select-image.js';
export { createMemoryRevisionsAdapter, RevisionError, REVISION_ERROR_CODES, REVISION_LIMITS } from './editor/revisions.js';
export type { AutosaveOptions, AutosaveMeta, AutosaveReason, AutosaveDraft, RevisionsAdapter, RevisionMeta, Revision, RevisionDraft, RevisionErrorCode, SaveState, SaveStatus, MemoryRevisionsOptions } from './editor/revisions.js';
