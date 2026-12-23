export function downloadJson(filename: string, report: unknown) {
  const file = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  downloadFile(filename, file);
}

export function downloadFile(filename: string, file: Blob) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Give the browser time to start reading the download before releasing its URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
