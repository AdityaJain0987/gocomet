export class AppError extends Error {
  constructor(status, code, message, fieldErrors = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export const notFound = (message) => new AppError(404, 'NOT_FOUND', message);
export const conflict = (code, message) => new AppError(409, code, message);
export const forbidden = (message) => new AppError(403, 'NOT_INVITED', message);

export function validationError(fieldErrors) {
  const first = Object.values(fieldErrors)[0];
  return new AppError(400, 'VALIDATION_ERROR', first ?? 'Invalid input', fieldErrors);
}
