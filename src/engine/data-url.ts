/**
 * Bytes as a `data:` address. A page's policy for images allows `data:` where it may not allow `blob:` (the Workspace's
 * editors page allows `'self' data:`), so the editor draws what it is given whatever page it is drawn in.
 */
export function dataUrlOf(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('The image could not be read.'));
        reader.readAsDataURL(blob);
    });
}
