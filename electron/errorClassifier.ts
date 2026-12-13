export type AppErrorCode =
  | 'DNS_NOT_FOUND'
  | 'CONNECTION_REFUSED'
  | 'TIMEOUT'
  | 'INVALID_API_KEY'
  | 'INVALID_HEADER_KEY'
  | 'WRONG_BASE_URL'
  | 'RATE_LIMITED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'SSL_ERROR'
  | 'NETWORK_UNREACHABLE'
  | 'UNKNOWN_ERROR';

export interface ClassifiedError {
  code: AppErrorCode;
  description: string;
  rawError: string;
}

export interface ErrorLogEntry {
  id: string;
  code: AppErrorCode;
  description: string;
  section: string;
  timestamp: string;
  rawError: string;
}

function extractCauseCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as {
    code?: unknown;
    name?: unknown;
    cause?: { code?: unknown; name?: unknown; errors?: Array<{ code?: unknown }> };
  };

  if (typeof e.cause?.code === 'string' && e.cause.code.trim()) {
    return e.cause.code.trim().toUpperCase();
  }
  if (Array.isArray(e.cause?.errors)) {
    for (const sub of e.cause.errors) {
      if (typeof sub?.code === 'string' && sub.code.trim()) {
        return sub.code.trim().toUpperCase();
      }
    }
  }
  if (typeof e.code === 'string' && e.code.trim()) {
    return e.code.trim().toUpperCase();
  }
  return null;
}

export function formatRawError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) {
    const parts: string[] = [];
    if (err.name && err.name !== 'Error') {
      parts.push(`${err.name}: ${err.message}`);
    } else {
      parts.push(err.message);
    }
    const e = err as { cause?: unknown; stack?: string };
    if (e.cause !== undefined && e.cause !== null) {
      if (e.cause instanceof Error) {
        const causeObj = e.cause as { code?: unknown };
        const codeTag = typeof causeObj.code === 'string' ? ` [code: ${causeObj.code}]` : '';
        parts.push(`cause: ${e.cause.message}${codeTag}`);
      } else {
        try {
          parts.push(`cause: ${JSON.stringify(e.cause)}`);
        } catch {
          parts.push(`cause: ${String(e.cause)}`);
        }
      }
    }
    if (err.stack) {
      parts.push(err.stack);
    }
    return parts.join('\n');
  }
  try {
    return JSON.stringify(err, null, 2);
  } catch {
    return String(err);
  }
}

export function classifyHttpStatus(status: number, rawBody = ''): ClassifiedError {
  const fullRaw = rawBody ? `HTTP ${status}\n${rawBody}` : `HTTP ${status}`;
  const lower = rawBody.toLowerCase();
  if (status === 401 || status === 403) {
    return {
      code: 'INVALID_API_KEY',
      description: 'المفتاح غلط أو منتهي',
      rawError: fullRaw,
    };
  }
  if (status === 404) {
    return {
      code: 'WRONG_BASE_URL',
      description: 'المسار غلط',
      rawError: fullRaw,
    };
  }
  if (
    status === 503 ||
    lower.includes('no candidate model') ||
    lower.includes('no key configured') ||
    lower.includes('usable provider key') ||
    lower.includes('all models exhausted')
  ) {
    return {
      code: 'PROVIDER_NOT_CONFIGURED',
      description:
        'الـ Proxy / المزود ده مفيهوش مفتاح API شغال جوه لوحة التحكم بتاعته أو كل الموديلات خلصت حالياً',
      rawError: fullRaw,
    };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      description: 'تم تجاوز حد الطلبات المسموح (Rate Limit)',
      rawError: fullRaw,
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    description: `خطأ غير متوقع من الخادم (HTTP ${status})`,
    rawError: fullRaw,
  };
}

export function classifyError(err: unknown, httpStatus?: number | null): ClassifiedError {
  const rawError = formatRawError(err);

  if (typeof httpStatus === 'number' && httpStatus >= 400) {
    return classifyHttpStatus(httpStatus, rawError);
  }

  const causeCode = extractCauseCode(err);
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = `${msg}\n${rawError}`.toLowerCase();

  // Masked / non-Latin1 characters inside HTTP Authorization header
  if (
    lower.includes('bytestring') ||
    lower.includes('greater than 255') ||
    lower.includes('رموز إخفاء') ||
    lower.includes('invalid_header_key')
  ) {
    return {
      code: 'INVALID_HEADER_KEY',
      description:
        'المفتاح يحتوي على رموز إخفاء (•••) أو أحرف غير صالحة — الصق المفتاح الأصلي كامل بدون نسخ القناع',
      rawError,
    };
  }

  // SSL / TLS hostname errors
  if (
    (causeCode && causeCode.includes('SSL')) ||
    lower.includes('err_ssl_') ||
    lower.includes('tlsv1_alert_unrecognized_name') ||
    lower.includes('cert_') ||
    lower.includes('ssl routines')
  ) {
    return {
      code: 'SSL_ERROR',
      description:
        'شهادة SSL أو رابط الواجهة (Base URL) غير صحيح — تأكد من الدومين المكتوب واستخدام الرابط الرسمي',
      rawError,
    };
  }

  if (causeCode === 'ENOTFOUND' || lower.includes('enotfound')) {
    return {
      code: 'DNS_NOT_FOUND',
      description: 'العنوان ده مش موجود',
      rawError,
    };
  }
  if (causeCode === 'ECONNREFUSED' || lower.includes('econnrefused')) {
    return {
      code: 'CONNECTION_REFUSED',
      description: 'العنوان موجود بس مفيش برنامج شغال عليه',
      rawError,
    };
  }
  if (
    causeCode === 'ETIMEDOUT' ||
    causeCode === 'UND_ERR_CONNECT_TIMEOUT' ||
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    lower.includes('etimedout') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('انتهت مهلة') ||
    lower.includes('aborted')
  ) {
    return {
      code: 'TIMEOUT',
      description: 'انتهت مهلة الاتصال بالخادم',
      rawError,
    };
  }
  if (
    causeCode === 'ENETUNREACH' ||
    causeCode === 'EHOSTUNREACH' ||
    causeCode === 'EAI_AGAIN'
  ) {
    return {
      code: 'NETWORK_UNREACHABLE',
      description: 'تعذر الوصول إلى الشبكة',
      rawError,
    };
  }

  // Check HTTP 503 / missing provider key BEFORE rate-limit wording check
  if (
    /\bhttp\s*503\b/.test(lower) ||
    lower.includes('no candidate model') ||
    lower.includes('no key configured') ||
    lower.includes('usable provider key') ||
    lower.includes('all models exhausted')
  ) {
    return {
      code: 'PROVIDER_NOT_CONFIGURED',
      description:
        'الـ Proxy / المزود ده مفيهوش مفتاح API شغال جوه لوحة التحكم بتاعته أو كل الموديلات خلصت حالياً',
      rawError,
    };
  }

  // Fallback inspection for HTTP codes embedded in plain error messages
  if (/\bhttp\s*401\b|\bhttp\s*403\b|\b401\b|\b403\b/.test(lower)) {
    return {
      code: 'INVALID_API_KEY',
      description: 'المفتاح غلط أو منتهي',
      rawError,
    };
  }
  if (/\bhttp\s*404\b|\bstatus[:\s]*404\b/.test(lower)) {
    return {
      code: 'WRONG_BASE_URL',
      description: 'المسار غلط',
      rawError,
    };
  }
  if (/\bhttp\s*429\b|\bstatus[:\s]*429\b|rate[_\s-]?limit/.test(lower)) {
    return {
      code: 'RATE_LIMITED',
      description: 'تم تجاوز حد الطلبات المسموح (Rate Limit)',
      rawError,
    };
  }

  return {
    code: 'UNKNOWN_ERROR',
    description: msg && msg !== 'fetch failed' ? msg : 'حدث خطأ غير معروف',
    rawError,
  };
}
