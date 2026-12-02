export async function isCameraAvailable() {
  return Boolean(navigator.mediaDevices?.getUserMedia);
}
