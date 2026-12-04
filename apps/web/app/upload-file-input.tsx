'use client';
import { maxImportBytes } from '../lib/upload-limits';

export function UploadFileInput({
  accept,
  tooLarge,
  maxBytes = maxImportBytes,
}: {
  accept: string;
  tooLarge: string;
  maxBytes?: number;
}) {
  return (
    <input
      name="file"
      type="file"
      accept={accept}
      required
      onChange={({ currentTarget }) => {
        const size = currentTarget.files?.[0]?.size ?? 0;
        currentTarget.setCustomValidity(size > maxBytes ? tooLarge : '');
      }}
    />
  );
}
