import { isValidGitHubRepoUrl, isValidHttpUrl } from './validation.ts';

const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'md',
  'txt',
  'pptx',
  'zip'
]);

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/markdown',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip'
]);

export const MAX_SUBMISSION_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export function sanitizeUploadFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() || 'attachment';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.');
  return cleaned.slice(0, 120) || 'attachment';
}

export function validateSubmissionAttachmentMetadata(params: {
  name: string;
  mimeType: string;
  sizeBytes: number;
}): { valid: boolean; sanitizedName: string; reason?: string } {
  const sanitizedName = sanitizeUploadFilename(params.name);
  const ext = (sanitizedName.split('.').pop() || '').toLowerCase();

  if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      sanitizedName,
      reason: `Unsupported file extension ".${ext}". Allowed: ${Array.from(ALLOWED_ATTACHMENT_EXTENSIONS).join(', ')}.`
    };
  }
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(params.mimeType.toLowerCase())) {
    return {
      valid: false,
      sanitizedName,
      reason: `Unsupported MIME type "${params.mimeType}".`
    };
  }
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return {
      valid: false,
      sanitizedName,
      reason: 'File size must be a positive integer.'
    };
  }
  if (params.sizeBytes > MAX_SUBMISSION_ATTACHMENT_BYTES) {
    return {
      valid: false,
      sanitizedName,
      reason: `File exceeds the ${Math.round(MAX_SUBMISSION_ATTACHMENT_BYTES / (1024 * 1024))} MB limit.`
    };
  }
  return { valid: true, sanitizedName };
}

export function validateSubmissionLinks(params: {
  githubUrl?: string;
  demoUrl?: string;
  videoUrl?: string;
  screenshotUrls?: string[];
  requireGitHubUrl: boolean;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const gh = (params.githubUrl || '').trim();
  if (params.requireGitHubUrl && !gh) {
    errors.push('A valid GitHub repository URL is required for final submission.');
  } else if (gh) {
    if (!isValidGitHubRepoUrl(gh)) {
      errors.push('githubUrl must be a valid https://github.com/<owner>/<repo> URL.');
    }
    try {
      const parsed = new URL(gh);
      if (parsed.username || parsed.password) {
        errors.push('githubUrl must not embed credentials.');
      }
    } catch {
      errors.push('githubUrl is malformed.');
    }
  }

  for (const [label, url] of [
    ['demoUrl', params.demoUrl || ''],
    ['videoUrl', params.videoUrl || '']
  ] as const) {
    const trimmed = url.trim();
    if (trimmed && !isValidHttpUrl(trimmed)) {
      errors.push(`${label} must be a valid http:// or https:// URL.`);
    }
  }

  for (const shot of params.screenshotUrls || []) {
    const trimmed = (shot || '').trim();
    if (trimmed && !isValidHttpUrl(trimmed)) {
      errors.push(`Screenshot URL "${trimmed.slice(0, 60)}" must start with http:// or https://.`);
    }
  }

  return { valid: errors.length === 0, errors };
}
