export class SocktError extends Error {
  slug?: string;
  statusCode?: number;

  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message);
    this.name = "SocktError";
    this.slug = opts?.slug;
    this.statusCode = opts?.statusCode;
  }
}

export class AuthenticationError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "AuthenticationError";
  }
}

export class NoCapacityError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "NoCapacityError";
  }
}

export class SandboxNotRunningError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "SandboxNotRunningError";
  }
}

export class TopUpFailedError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "TopUpFailedError";
  }
}

export class HostUnreachableError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "HostUnreachableError";
  }
}

export class RateLimitedError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "RateLimitedError";
  }
}

export class APIError extends SocktError {
  constructor(message: string, opts?: { slug?: string; statusCode?: number }) {
    super(message, opts);
    this.name = "APIError";
  }
}

export function raiseForStatus(statusCode: number, body: Record<string, unknown> | null): void {
  if (statusCode < 400) return;

  const slug = String(body?.code ?? body?.error ?? "");
  const message = String(body?.message ?? (slug || `HTTP ${statusCode}`));
  const opts = { slug, statusCode };

  if (statusCode === 401 || statusCode === 403) throw new AuthenticationError(message, opts);
  if (statusCode === 402) throw new TopUpFailedError(message, opts);
  if (statusCode === 429) throw new RateLimitedError(message, opts);
  if (statusCode === 502) throw new HostUnreachableError(message, opts);
  if (statusCode === 503) {
    if (slug.includes("no_capacity")) throw new NoCapacityError(message, opts);
    throw new HostUnreachableError(message, opts);
  }
  throw new APIError(message, opts);
}
