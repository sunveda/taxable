// File limits are below the web server's multipart request limit.
export const maxImportBytes = 4 * 1024 * 1024;
export const importAccount = /^[A-Za-z0-9._-]{1,64}$/;
export const maxStatementBytes = 1024 * 1024;
