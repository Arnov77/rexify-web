// Validasi statis kode plugin custom sebelum disimpan/dieksekusi (port dari rexify-lab).
// Filosofi fail-closed: apa pun yang tidak jelas diizinkan, tolak.
import { parse } from 'acorn';

export const MAX_CODE_BYTES = 50 * 1024;

// Modul yang boleh di-import plugin. Kosong: SDK sudah di-inject lewat parameter.
const ALLOWED_IMPORTS = new Set<string>([]);

const FORBIDDEN_GLOBALS = new Set([
  'require',
  'process',
  'global',
  'globalThis',
  'eval',
  'Function',
  'Buffer',
  'fetch',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'constructor',
  '__proto__',
  'importScripts',
  'Worker',
  'WebSocket',
]);

interface AstNode {
  type: string;
  [key: string]: unknown;
}

function collect(node: AstNode, errors: string[]): void {
  switch (node.type) {
    case 'ImportDeclaration':
      if (!ALLOWED_IMPORTS.has(String(node.source && (node.source as AstNode).value))) {
        errors.push(`Import tidak diizinkan: ${String((node.source as AstNode)?.value)}`);
      }
      break;
    case 'ImportExpression':
      errors.push('Dynamic import() tidak diizinkan');
      break;
    case 'CallExpression': {
      const callee = node.callee as AstNode;
      if (callee.type === 'Identifier' && FORBIDDEN_GLOBALS.has(callee.name as string)) {
        errors.push(`Panggilan terlarang: ${callee.name}()`);
      }
      if (
        callee.type === 'MemberExpression' &&
        (callee.property as AstNode)?.type === 'Identifier' &&
        FORBIDDEN_GLOBALS.has((callee.property as AstNode).name as string) &&
        (callee.property as AstNode).name !== 'call'
      ) {
        // akses properti seperti process.exit dianggap pemakaian global terlarang.
        errors.push(`Akses terlarang: .${String((callee.property as AstNode).name)}`);
      }
      break;
    }
    case 'NewExpression': {
      const callee = node.callee as AstNode;
      if (callee.type === 'Identifier' && FORBIDDEN_GLOBALS.has(callee.name as string)) {
        errors.push(`new ${callee.name}() tidak diizinkan`);
      }
      break;
    }
    case 'MemberExpression': {
      const object = node.object as AstNode;
      const property = node.property as AstNode;
      if (object.type === 'Identifier' && FORBIDDEN_GLOBALS.has(object.name as string)) {
        errors.push(`Akses ke global terlarang: ${object.name}`);
      }
      if (
        property?.type === 'Identifier' &&
        (property.name === 'constructor' || property.name === '__proto__')
      ) {
        errors.push(`Akses properti terlarang: .${property.name}`);
      }
      break;
    }
    default:
      break;
  }

  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof (item as AstNode).type === 'string') collect(item as AstNode, errors);
      }
    } else if (value && typeof (value as AstNode).type === 'string') {
      collect(value as AstNode, errors);
    }
  }
}

export interface ScanResult {
  ok: boolean;
  errors: string[];
}

export function scanPluginCode(code: string): ScanResult {
  const errors: string[] = [];

  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    return { ok: false, errors: [`Kode terlalu besar (maks ${MAX_CODE_BYTES / 1024}KB)`] };
  }

  let ast: AstNode;
  try {
    ast = parse(code, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowHashBang: true,
      locations: false,
    }) as unknown as AstNode;
  } catch (err) {
    return { ok: false, errors: [`Kode tidak bisa diparse: ${(err as Error).message}`] };
  }

  collect(ast, errors);
  return { ok: errors.length === 0, errors };
}
