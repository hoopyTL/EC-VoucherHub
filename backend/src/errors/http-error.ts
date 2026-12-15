import { AppError } from '~/utils/app-error'
import { ErrorCode, type ErrorCodeValue } from '~/utils/error-codes'

const statusToErrorCode: Record<number, ErrorCodeValue> = {
  400: ErrorCode.BAD_REQUEST,
  401: ErrorCode.UNAUTHORIZED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.RESOURCE_NOT_FOUND,
  409: ErrorCode.CONFLICT,
  422: ErrorCode.UNPROCESSABLE_ENTITY
}

export class HttpError extends AppError {
  constructor(statusCode: number, message: string, details?: unknown) {
    super(message, statusCode, statusToErrorCode[statusCode] ?? ErrorCode.INTERNAL_ERROR, details)
    this.name = 'HttpError'
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, details)
export const notFound = (message: string) => new HttpError(404, message)
export const conflict = (message: string, details?: unknown) => new HttpError(409, message, details)
