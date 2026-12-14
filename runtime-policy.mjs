export const permitsRemoteDiagnostics = ({hydrated, localOnly, online, topic}) =>
  hydrated === true && localOnly === false && online === true && /^[A-Za-z0-9_-]{20,64}$/.test(topic || "");

export function verificationSummary(result) {
  const verified = !result.demo && !result.visionOnly && result.mode !== "s0" &&
    result.verificationPerformed === true;
  return {
    verified,
    status: result.demo ? "demo" : result.visionOnly ? "vision-preview" : "complete",
    scope: verified ? "local logic/math/source consistency; no external web verification" : "none",
  };
}

export function safeDiagnosticDetails(details) {
  const safe = {};
  for (const [k,v] of Object.entries(details || {})) {
    if (/^(modelReady|visionReady|serviceWorker|secureContext|persistentStorageSupported|hasImages|visionOnly|progress|imageCount|taskChars|textAttachmentChars|finalChars|redirected|status|ok)$/.test(k) && (typeof v === "boolean" || Number.isFinite(v))) safe[k] = v;
    if (k === "mode" && /^s[0-3]$/.test(v)) safe[k] = v;
  }
  return safe;
}

// Project old and new local records onto the same shareable form.
export function safeDiagnosticEvent(event) {
  const {version, stage, ts, level, online, webgpu, modelReady, visionReady, details} = event || {};
  const out = {details: safeDiagnosticDetails(details)};
  if (/^\d+\.\d+\.\d+$/.test(version)) out.version = version;
  if (typeof stage === "string" && /^[a-z_]{1,60}$/.test(stage)) out.stage = stage;
  if (typeof ts === "string" && /^\d{4}-\d\d-\d\dT[0-9:.]+Z$/.test(ts)) out.ts = ts;
  if (level === "info" || level === "error" || level === "warn") out.level = level;
  for (const [k,v] of Object.entries({online,webgpu,modelReady,visionReady})) if (typeof v === "boolean") out[k] = v;
  return out;
}
