/** Hand the user a file to save. */
export function downloadFile(name: string, data: Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Safari and Firefox can read the blob after click() returns; revoking it right away can fail the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
