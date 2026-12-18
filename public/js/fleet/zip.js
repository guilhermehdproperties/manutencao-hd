// Ficheiros de um ZIP, sem bibliotecas: lê o índice do ZIP e o browser descomprime (DecompressionStream, "deflate-raw").
// Serve para carregar de uma vez as faturas do combustível que a Radius envia num ZIP. Também corre no Node (testes).

const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;

export class ZipError extends Error {}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Os ficheiros cujo nome passa no filtro, como [{ name, path, data }] (name sem as pastas; path com elas). Os do macOS
// ("__MACOSX/", "._x") ficam de fora.
export async function filesInZip(buf, keep = () => true) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === EOCD) { end = i; break; }
  }
  if (end < 0) throw new ZipError('Não é um ZIP válido.');
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== CENTRAL) throw new ZipError('Não é um ZIP válido.');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true), full = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const path = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const name = path.split('/').pop();
    if (!name || path.startsWith('__MACOSX/') || name.startsWith('._') || !keep(name)) continue;
    if (flags & 1) throw new ZipError(`O ficheiro ${name} do ZIP está protegido por palavra-passe.`);
    if (size === 0xffffffff || full === 0xffffffff || local === 0xffffffff) throw new ZipError('O ZIP é demasiado grande.');
    if (local + 30 > buf.length || dv.getUint32(local, true) !== LOCAL) throw new ZipError('Não é um ZIP válido.');
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    if (start + size > buf.length) throw new ZipError('O ZIP está incompleto.');
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.push({ name, path, data: raw.slice() });
    else if (method === 8) out.push({ name, path, data: await inflate(raw) });
    else throw new ZipError(`O ficheiro ${name} do ZIP está comprimido de uma forma que a aplicação não conhece.`);
  }
  return out;
}
