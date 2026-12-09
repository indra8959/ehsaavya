export function uploadWithProgress(path, file, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', path);
    request.responseType = 'json';
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = event => onProgress(Math.min(99, Math.floor(event.loaded / file.size * 100)));
    request.upload.onload = () => onProgress(100);
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response?.id) {
        resolve(request.response);
      } else {
        const detail = request.response?.detail;
        reject(new Error(typeof detail === 'string' ? detail : 'Upload failed. Check the file details and try again.'));
      }
    };
    request.onerror = () => reject(new Error('Connection lost during upload. Try again.'));
    request.onabort = () => reject(new Error('Upload was interrupted.'));
    request.send(file);
  });
}

