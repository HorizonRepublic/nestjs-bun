export const sendRecording = (file: Blob): Promise<Response> =>
  // #region send
  fetch('/recordings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
// #endregion
