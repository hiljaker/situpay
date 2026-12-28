export type ErrorDetail = Record<string, unknown> | string;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'ApiError';
  }

  static unauthenticated(message = 'Sesi tidak ditemukan atau sudah berakhir'): ApiError {
    return new ApiError(401, 'UNAUTHENTICATED', message);
  }

  static forbidden(code: string, message: string): ApiError {
    return new ApiError(403, code, message);
  }

  static notFound(message = 'Data tidak ditemukan'): ApiError {
    return new ApiError(404, 'NOT_FOUND', message);
  }

  static conflict(code: string, message: string, details?: ErrorDetail[]): ApiError {
    return new ApiError(409, code, message, details);
  }

  static validation(message: string, details?: ErrorDetail[]): ApiError {
    return new ApiError(400, 'VALIDATION_ERROR', message, details);
  }
}
