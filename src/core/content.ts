import { createHash } from 'crypto';
export function hashContent(text: string): string { return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex'); }
/** Decode supported workspace text without dropping a UTF-8 BOM from its content. */
export function decodeUtf8Text(buffer:Buffer):string{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer);}
export function isSupportedText(buffer: Buffer): boolean { if (buffer.includes(0) || buffer.length > 10 * 1024 * 1024) return false; try { decodeUtf8Text(buffer); return true; } catch { return false; } }
