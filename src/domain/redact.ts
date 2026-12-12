const SENSITIVE_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|x-csrf-token|x-xsrf-token|x-amz-security-token)$|token|secret|session|password|signature|credential/iu;
const SENSITIVE_PARAM = /token|key|secret|password|passwd|pwd|auth|session|sig|signature|code|jwt|csrf|otp|bearer|credential/iu;

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…(+${text.length - max} chars)`;
}

/** Header names are kept (they matter for debugging); sensitive values never are. */
export function redactHeaders(
  headers: Record<string, unknown> | undefined,
  maxValue = 120,
  maxCount = 20,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {}).slice(0, maxCount)) {
    const lower = name.toLowerCase();
    out[lower] = SENSITIVE_HEADER.test(lower) ? "[redacted]" : truncate(String(value), maxValue);
  }
  return out;
}

export function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_PARAM.test(key)) url.searchParams.set(key, "[redacted]");
    }
    if (url.protocol === "data:") return `${url.protocol}…`;
    return truncate(decodeURIComponent(url.toString()).replace(/%5Bredacted%5D/giu, "[redacted]"), 300);
  } catch {
    return truncate(raw.replace(/([?&][^=&]*(?:token|key|secret|password|auth|session|sig|code)[^=&]*=)[^&]*/giu, "$1[redacted]"), 300);
  }
}

/** Request/response bodies: short, with obvious secrets masked. */
export function redactBody(text: string | undefined, max = 300): string | undefined {
  if (!text) return undefined;
  const masked = text
    .replace(/("(?:[^"]*(?:password|passwd|secret|token|api[_-]?key|authorization|otp|code)[^"]*)"\s*:\s*)"[^"]*"/giu, '$1"[redacted]"')
    .replace(/((?:password|passwd|secret|token|api[_-]?key|otp|code)=)[^&\s]+/giu, "$1[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gu, "Bearer [redacted]");
  return truncate(masked, max);
}
