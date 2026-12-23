// The standalone public package also runs outside Lambda during deployment checks.
export function isPublicDemo(): boolean {
  return (
    Boolean(process.env['AWS_LAMBDA_FUNCTION_NAME']) || process.env['SVDT_PUBLIC_DEMO'] === '1'
  );
}

// The private web client currently represents one configured user for all requests.
// Never send public traffic to that user's ledger, or silently mask configuration errors.
export function checkDemoSettings(): void {
  if (
    isPublicDemo() &&
    (process.env['SVDT_API_URL'] || process.env['SVDT_API_KEY'] || process.env['SVDT_USER_ID'])
  ) {
    throw new Error('The public demo cannot use private API settings.');
  }
}
