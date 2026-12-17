export interface ExtensionManifestIdentity {
  publisher?: unknown;
  name?: unknown;
}

const identityPart = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/** Derive the extension ID from its manifest without hard-coding publisher or package name. */
export function extensionIdentifier(manifest: ExtensionManifestIdentity): string {
  const { publisher, name } = manifest;
  if (typeof publisher !== 'string' || !identityPart.test(publisher) || typeof name !== 'string' || !identityPart.test(name)) {
    throw new Error('The extension manifest has no valid publisher/name identity');
  }
  return `${publisher}.${name}`;
}

/** Build the VS Code settings search for this extension without hard-coding its identity. */
export function extensionSettingsQuery(manifest: ExtensionManifestIdentity): string {
  return `@ext:${extensionIdentifier(manifest)}`;
}
