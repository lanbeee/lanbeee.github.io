const SHARE_SCHEMA_VERSION = 1;
const SHARE_ID_BYTES = 16;
const SHARE_KEY_BYTES = 32;
const SHARE_NONCE_BYTES = 12;
const AGENDA_PAIR_PROTOCOL_VERSION = 2;
const AGENDA_PAIR_WINDOW_MS = 2 * 60 * 1000;

function shareConfigured(){
  // The Play launch build compiles sharing out: no relay request may leave
  // the app, even when saved pairing records from a personal build exist.
  // An absent bridge or older shim without the member keeps prior behavior.
  if(globalThis.TingsNative?.sharingEnabled === false) return false;
  // Native personal clones use the same authenticated, encrypted relay as
  // the PWA. The local WebView origin never grants access by itself.
  const url = typeof shareWorkerBaseUrl === 'function'
    ? shareWorkerBaseUrl()
    : (typeof SHARE_WORKER_URL !== 'undefined' ? SHARE_WORKER_URL : '');
  return Boolean(url) && !String(url).includes('YOUR-ACCOUNT');
}

function shareRandomHex(byteLength){
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return shareBytesToHex(bytes);
}

function shareBytesToHex(bytes){
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for(const b of view) out += b.toString(16).padStart(2,'0');
  return out;
}

function shareHexToBytes(hex){
  const out = new Uint8Array(hex.length / 2);
  for(let i = 0;i < out.length;i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function shareBytesToB64(bytes){
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for(let i = 0;i < view.length;i += 0x8000){
    bin += String.fromCharCode.apply(null, view.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function shareB64ToBytes(value){
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for(let i = 0;i < bin.length;i++) out[i] = bin.charCodeAt(i);
  return out;
}

function shareAadBytes(fields){
  return new TextEncoder().encode([
    fields.schemaVersion,
    fields.objectId,
    fields.recordKind,
    fields.revision,
    fields.operationId || ''
  ].join('|'));
}

async function shareImportAesKey(contentKeyHex){
  return crypto.subtle.importKey('raw', shareHexToBytes(contentKeyHex), 'AES-GCM', false, ['encrypt','decrypt']);
}

// Compression happens before encryption. A whole library with its full history
// is repetitive JSON and shrinks to roughly a tenth. Null where unsupported.
async function shareGzip(bytes){
  if(typeof CompressionStream !== 'function' || typeof Response !== 'function') return null;
  try{
    const stream = new Response(bytes).body.pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }catch(_){ return null; }
}

async function shareGunzip(bytes){
  if(typeof DecompressionStream === 'function'){
    const stream = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return shareInflateGzip(bytes);
}

// iOS 16.0–16.3 cannot decompress natively. Plain RFC 1951 inflate; AES-GCM has
// already proved the bytes are exactly what the other device sent.
function shareInflateGzip(data){
  let at = 10;
  const flags = data[3];
  if(flags & 4) at += 2 + data[at] + data[at + 1] * 256;
  if(flags & 8) while(data[at++]);
  if(flags & 16) while(data[at++]);
  if(flags & 2) at += 2;
  const end = data.length;
  const size = data[end - 4] + data[end - 3] * 256 + data[end - 2] * 65536 + data[end - 1] * 16777216;
  const out = new Uint8Array(size);
  let pos = 0, hold = 0, bits = 0;
  const read = count=>{
    while(bits < count){ hold |= data[at++] << bits; bits += 8; }
    const value = hold & ((1 << count) - 1);
    hold >>>= count; bits -= count;
    return value;
  };
  const table = lengths=>{
    const counts = new Uint16Array(16), offsets = new Uint16Array(16), symbols = new Uint16Array(lengths.length);
    for(const length of lengths) counts[length]++;
    counts[0] = 0;
    for(let i=1;i<16;i++) offsets[i] = offsets[i - 1] + counts[i - 1];
    lengths.forEach((length,symbol)=>{ if(length) symbols[offsets[length]++] = symbol; });
    return {counts,symbols};
  };
  const symbol = tree=>{
    let code = 0, first = 0, index = 0;
    for(let length=1;length<16;length++){
      code |= read(1);
      const count = tree.counts[length];
      if(code - count < first) return tree.symbols[index + (code - first)];
      index += count; first = (first + count) << 1; code <<= 1;
    }
    throw new Error('invalid_archive');
  };
  const lengthBase = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const lengthExtra = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const distBase = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const distExtra = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  let last = 0;
  while(!last){
    last = read(1);
    const type = read(2);
    if(type === 0){
      hold = 0; bits = 0;
      const length = data[at] + data[at + 1] * 256;
      at += 4;
      out.set(data.subarray(at,at + length),pos);
      at += length; pos += length;
      continue;
    }
    let literals, distances;
    if(type === 1){
      literals = table(Array.from({length:288},(_,i)=>i < 144 ? 8 : (i < 256 ? 9 : (i < 280 ? 7 : 8))));
      distances = table(new Array(30).fill(5));
    }else if(type === 2){
      const hlit = read(5) + 257, hdist = read(5) + 1, hclen = read(4) + 4;
      const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15], codes = new Array(19).fill(0);
      for(let i=0;i<hclen;i++) codes[order[i]] = read(3);
      const codeTree = table(codes), lengths = [];
      while(lengths.length < hlit + hdist){
        const next = symbol(codeTree);
        if(next < 16){ lengths.push(next); continue; }
        const value = next === 16 ? lengths[lengths.length - 1] : 0;
        let repeat = next === 16 ? 3 + read(2) : (next === 17 ? 3 + read(3) : 11 + read(7));
        while(repeat--) lengths.push(value);
      }
      literals = table(lengths.slice(0,hlit));
      distances = table(lengths.slice(hlit));
    }else throw new Error('invalid_archive');
    for(;;){
      const next = symbol(literals);
      if(next === 256) break;
      if(next < 256){ out[pos++] = next; continue; }
      let length = lengthBase[next - 257] + read(lengthExtra[next - 257]);
      const code = symbol(distances);
      const distance = distBase[code] + read(distExtra[code]);
      while(length--){ out[pos] = out[pos - distance]; pos++; }
    }
  }
  if(pos !== size) throw new Error('invalid_archive');
  return out;
}

async function shareEncrypt(contentKeyHex, plaintext, fields){
  const key = await shareImportAesKey(contentKeyHex);
  const nonce = crypto.getRandomValues(new Uint8Array(SHARE_NONCE_BYTES));
  const encoded = plaintext instanceof Uint8Array ? plaintext : new TextEncoder().encode(JSON.stringify(plaintext));
  const ciphertext = await crypto.subtle.encrypt(
    { name:'AES-GCM', iv:nonce, additionalData:shareAadBytes(fields) },
    key,
    encoded
  );
  return {
    schemaVersion:fields.schemaVersion,
    recordKind:fields.recordKind,
    objectId:fields.objectId,
    revision:fields.revision,
    operationId:fields.operationId,
    op:fields.op,
    logId:fields.logId,
    nonce:shareBytesToHex(nonce),
    ciphertext:shareBytesToB64(new Uint8Array(ciphertext))
  };
}

async function shareDecrypt(contentKeyHex, envelope){
  const key = await shareImportAesKey(contentKeyHex);
  const bytes = await crypto.subtle.decrypt(
    {
      name:'AES-GCM',
      iv:shareHexToBytes(envelope.nonce),
      additionalData:shareAadBytes(envelope)
    },
    key,
    shareB64ToBytes(envelope.ciphertext)
  );
  let plain = new Uint8Array(bytes);
  // JSON never starts with the gzip signature.
  if(plain[0] === 0x1f && plain[1] === 0x8b) plain = await shareGunzip(plain);
  return JSON.parse(new TextDecoder().decode(plain));
}

function shareNewItemSecrets(){
  return {
    id:shareRandomHex(SHARE_ID_BYTES),
    contentKey:shareRandomHex(SHARE_KEY_BYTES),
    ownerCredential:shareRandomHex(SHARE_KEY_BYTES),
    claimSecret:shareRandomHex(SHARE_KEY_BYTES)
  };
}

function shareNewAgendaSecrets(){
  return {
    id:shareRandomHex(SHARE_ID_BYTES),
    contentKey:shareRandomHex(SHARE_KEY_BYTES),
    replicaKey:shareRandomHex(SHARE_KEY_BYTES),
    ownerCredential:shareRandomHex(SHARE_KEY_BYTES)
  };
}

const AGENDA_PAIR_CODE_DIGITS = 8;

async function shareSha256Hex(value){
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(value)));
  return shareBytesToHex(digest);
}

function shareNewAgendaPairCode(){
  let code = '';
  while(code.length < AGENDA_PAIR_CODE_DIGITS){
    const bytes = crypto.getRandomValues(new Uint8Array(AGENDA_PAIR_CODE_DIGITS));
    for(const byte of bytes){
      if(byte >= 250) continue;
      code += String(byte % 10);
      if(code.length === AGENDA_PAIR_CODE_DIGITS) break;
    }
  }
  return code;
}

function shareNormalizeAgendaPairCode(value){
  return String(value || '').replace(/[^0-9]/g,'').slice(0,AGENDA_PAIR_CODE_DIGITS);
}

function shareFormatAgendaPairCode(value){
  const code = shareNormalizeAgendaPairCode(value);
  return code.length > 4 ? `${code.slice(0,4)}-${code.slice(4)}` : code;
}

async function shareAgendaPairConfirmationProof(pairingId,code){
  return shareSha256Hex(`tings-agenda-pair-code-v1|${pairingId}|${shareNormalizeAgendaPairCode(code)}`);
}

function shareAgendaPairPublicKey(key){
  return {
    kty:'EC',
    crv:'P-256',
    x:String(key && key.x || ''),
    y:String(key && key.y || ''),
    ext:true
  };
}

function shareAgendaPairPublicKeyValid(key){
  return Boolean(key)
    && key.kty === 'EC'
    && key.crv === 'P-256'
    && key.ext === true
    && /^[A-Za-z0-9_-]{43}$/.test(key.x || '')
    && /^[A-Za-z0-9_-]{43}$/.test(key.y || '');
}

async function shareNewAgendaPairingRequest(){
  const pairingId = shareRandomHex(SHARE_ID_BYTES);
  const pollCredential = shareRandomHex(SHARE_KEY_BYTES);
  const deviceCredential = shareRandomHex(SHARE_KEY_BYTES);
  const confirmationCode = shareNewAgendaPairCode();
  const keyPair = await crypto.subtle.generateKey(
    { name:'ECDH',namedCurve:'P-256' },
    false,
    ['deriveKey']
  );
  const displayPublicKey = shareAgendaPairPublicKey(await crypto.subtle.exportKey('jwk',keyPair.publicKey));
  return {
    pairingId,
    pollCredential,
    deviceCredential,
    deviceCredentialHash:await shareSha256Hex(deviceCredential),
    confirmationCode,
    confirmationProof:await shareAgendaPairConfirmationProof(pairingId,confirmationCode),
    displayPublicKey,
    privateKey:keyPair.privateKey
  };
}

function shareAgendaPairAad(pairingId,feedId){
  return new TextEncoder().encode(`tings-agenda-pair-transfer-v1|${pairingId}|${feedId}`);
}

async function shareImportAgendaPairPublicKey(publicKey){
  if(!shareAgendaPairPublicKeyValid(publicKey)) throw new Error('invalid_pairing_key');
  return crypto.subtle.importKey(
    'jwk',
    shareAgendaPairPublicKey(publicKey),
    { name:'ECDH',namedCurve:'P-256' },
    false,
    []
  );
}

// With replicaKey for a second device, which gets the whole library. Without
// for a family, which has one key.
async function shareAgendaPairEncrypt(contentKey,feedId,pairingId,displayPublicKey,replicaKey){
  const displayKey = await shareImportAgendaPairPublicKey(displayPublicKey);
  const ownerKeys = await crypto.subtle.generateKey(
    { name:'ECDH',namedCurve:'P-256' },
    false,
    ['deriveKey']
  );
  const wrappingKey = await crypto.subtle.deriveKey(
    { name:'ECDH',public:displayKey },
    ownerKeys.privateKey,
    { name:'AES-GCM',length:256 },
    false,
    ['encrypt']
  );
  const nonce = crypto.getRandomValues(new Uint8Array(SHARE_NONCE_BYTES));
  if(replicaKey !== undefined && !/^[0-9a-f]{64}$/.test(String(replicaKey || ''))){
    throw new Error('invalid_replica_key');
  }
  const payload = {
    schemaVersion:1,
    protocolVersion:AGENDA_PAIR_PROTOCOL_VERSION,
    pairingId,
    feedId,
    contentKey,
    ...(replicaKey ? {replicaKey} : {})
  };
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt(
    { name:'AES-GCM',iv:nonce,additionalData:shareAgendaPairAad(pairingId,feedId) },
    wrappingKey,
    plaintext
  );
  return {
    ownerPublicKey:shareAgendaPairPublicKey(await crypto.subtle.exportKey('jwk',ownerKeys.publicKey)),
    nonce:shareBytesToHex(nonce),
    ciphertext:shareBytesToB64(new Uint8Array(ciphertext))
  };
}

async function shareAgendaPairDecrypt(transfer,privateKey,feedId,pairingId){
  const ownerKey = await shareImportAgendaPairPublicKey(transfer && transfer.ownerPublicKey);
  const wrappingKey = await crypto.subtle.deriveKey(
    { name:'ECDH',public:ownerKey },
    privateKey,
    { name:'AES-GCM',length:256 },
    false,
    ['decrypt']
  );
  const plaintext = await crypto.subtle.decrypt(
    {
      name:'AES-GCM',
      iv:shareHexToBytes(transfer.nonce),
      additionalData:shareAgendaPairAad(pairingId,feedId)
    },
    wrappingKey,
    shareB64ToBytes(transfer.ciphertext)
  );
  const payload = JSON.parse(new TextDecoder().decode(plaintext));
  if(payload.schemaVersion !== 1
    || payload.pairingId !== pairingId
    || payload.feedId !== feedId
    || !/^[0-9a-f]{64}$/.test(payload.contentKey || '')) throw new Error('invalid_pairing_transfer');
  if(payload.replicaKey && !/^[0-9a-f]{64}$/.test(payload.replicaKey)) throw new Error('invalid_pairing_transfer');
  return {
    contentKey:payload.contentKey,
    replicaKey:payload.replicaKey || null,
    protocolVersion:Number(payload.protocolVersion) || 1
  };
}
