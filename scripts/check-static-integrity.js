const fs = require('fs');
const path = require('path');

const VOID_TAGS = new Set(['image', 'input', 'slider', 'switch', 'progress', 'icon', 'import', 'include', 'wxs']);

const FORBIDDEN_RUNTIME_PATTERNS = [
  { name: 'window', regex: /\bwindow\b/ },
  { name: 'document', regex: /\bdocument\b/ },
  { name: 'Buffer', regex: /\bBuffer\b/ },
  { name: 'process', regex: /\bprocess\b/ },
  { name: 'globalThis', regex: /\bglobalThis\b/ },
  { name: '__dirname', regex: /\b__dirname\b/ },
  { name: '__filename', regex: /\b__filename\b/ },
  { name: 'createCanvasContext (deprecated)', regex: /\bcreateCanvasContext\b/ },
];

function collectFiles(dirPath, predicate, out = []) {
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFiles(entryPath, predicate, out);
    } else if (entry.isFile() && predicate(entryPath)) {
      out.push(entryPath);
    }
  }
  return out;
}

function stripCommentsAndStrings(source) {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];
    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
      index += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ' ';
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          index += 2;
          continue;
        }
        if (source[index] === quote) {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

function validateWxml(filePath, content) {
  const withoutComments = content.replace(/<!--[\s\S]*?-->/g, '');
  const openMustaches = (withoutComments.match(/\{\{/g) || []).length;
  const closeMustaches = (withoutComments.match(/\}\}/g) || []).length;
  if (openMustaches !== closeMustaches) {
    throw new Error(`Unbalanced mustache interpolation in ${filePath}: {{=${openMustaches}, }}=${closeMustaches}`);
  }

  const stack = [];
  const handlers = new Set();
  const assetRefs = new Set();
  const tagRegex = /<\/?([a-zA-Z][\w-]*)([^<>]*?)(\/?)>/g;
  let match;
  while ((match = tagRegex.exec(withoutComments)) !== null) {
    const [full, tagName, attrs, selfClosing] = match;
    const isClosing = full.startsWith('</');

    if (isClosing) {
      if (stack.length === 0) {
        throw new Error(`Unexpected closing tag </${tagName}> in ${filePath}`);
      }
      const top = stack.pop();
      if (top !== tagName) {
        throw new Error(`Mismatched closing tag in ${filePath}: expected </${top}>, found </${tagName}>`);
      }
      continue;
    }

    const bindRegex = /\b(?:bind|catch|mut-bind|capture-bind|capture-catch):?[a-zA-Z]+="([^"]+)"/g;
    let bindMatch;
    while ((bindMatch = bindRegex.exec(attrs)) !== null) {
      const handlerName = bindMatch[1].trim();
      if (handlerName && !handlerName.includes('{{')) {
        handlers.add(handlerName);
      }
    }

    const assetRegex = /(?:src|url)="(\/assets\/[^"{}]+)"/g;
    let assetMatch;
    while ((assetMatch = assetRegex.exec(attrs)) !== null) {
      assetRefs.add(assetMatch[1]);
    }

    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(tagName);
    }
  }

  if (stack.length > 0) {
    throw new Error(`Unclosed WXML tags in ${filePath}: ${stack.join(', ')}`);
  }

  return {
    handlers: Array.from(handlers),
    assetRefs: Array.from(assetRefs),
  };
}

function extractPageMethods(jsSource) {
  const methods = new Set();
  const methodRegex = /(?:^|\n)\s*(?:async\s+)?([a-zA-Z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  const propFnRegex = /(?:^|\n)\s*([a-zA-Z_$][\w$]*)\s*:\s*(?:async\s+)?function\b/g;
  let match;
  while ((match = methodRegex.exec(jsSource)) !== null) {
    methods.add(match[1]);
  }
  while ((match = propFnRegex.exec(jsSource)) !== null) {
    methods.add(match[1]);
  }
  return methods;
}

function validateWxss(filePath, content, rootDir) {
  let inComment = false;
  let braceDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    const next = content[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      i += 1;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) {
        throw new Error(`Unexpected "}" in WXSS file ${filePath}`);
      }
    } else if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) {
        throw new Error(`Unexpected ")" in WXSS file ${filePath}`);
      }
    }
  }

  if (inComment) {
    throw new Error(`Unclosed comment in WXSS file ${filePath}`);
  }
  if (braceDepth !== 0) {
    throw new Error(`Unbalanced braces in WXSS file ${filePath}: depth=${braceDepth}`);
  }
  if (parenDepth !== 0) {
    throw new Error(`Unbalanced parentheses in WXSS file ${filePath}: depth=${parenDepth}`);
  }

  const importRegex = /@import\s+['"]([^'"]+)['"]\s*;/g;
  let importMatch;
  while ((importMatch = importRegex.exec(content)) !== null) {
    const importPath = importMatch[1];
    const resolved = path.resolve(path.dirname(filePath), importPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Broken @import "${importPath}" in ${path.relative(rootDir, filePath)}`);
    }
  }
}

function checkStaticIntegrity(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const miniprogramDir = path.join(rootDir, 'miniprogram');
  const appJsonPath = path.join(miniprogramDir, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const pages = appJson.pages || [];

  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('miniprogram/app.json must declare at least one page');
  }

  let checkedHandlers = 0;
  let checkedAssets = 0;
  const referencedAssets = new Set();

  for (const pageRoute of pages) {
    const base = path.join(miniprogramDir, pageRoute);
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      const fullPath = `${base}.${ext}`;
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Missing page file: miniprogram/${pageRoute}.${ext}`);
      }
    }

    const wxmlPath = `${base}.wxml`;
    const jsPath = `${base}.js`;
    const wxml = fs.readFileSync(wxmlPath, 'utf8');
    const js = fs.readFileSync(jsPath, 'utf8');
    const { handlers, assetRefs } = validateWxml(path.relative(rootDir, wxmlPath), wxml);
    const methods = extractPageMethods(js);

    for (const handler of handlers) {
      if (!methods.has(handler)) {
        throw new Error(`WXML handler "${handler}" in miniprogram/${pageRoute}.wxml not found in ${pageRoute}.js`);
      }
      checkedHandlers += 1;
    }

    assetRefs.forEach((asset) => referencedAssets.add(asset));
  }

  const wxssFiles = collectFiles(miniprogramDir, (file) => file.endsWith('.wxss'));
  if (fs.existsSync(path.join(rootDir, 'app.wxss'))) {
    wxssFiles.push(path.join(rootDir, 'app.wxss'));
  }
  for (const wxssFile of wxssFiles) {
    validateWxss(wxssFile, fs.readFileSync(wxssFile, 'utf8'), rootDir);
  }

  const jsFiles = collectFiles(miniprogramDir, (file) => file.endsWith('.js'));
  for (const jsFile of jsFiles) {
    const raw = fs.readFileSync(jsFile, 'utf8');
    const stripped = stripCommentsAndStrings(raw);
    for (const pattern of FORBIDDEN_RUNTIME_PATTERNS) {
      if (pattern.regex.test(stripped)) {
        throw new Error(`Forbidden runtime global/API "${pattern.name}" found in ${path.relative(rootDir, jsFile)}`);
      }
    }
    const assetMatches = raw.match(/\/assets\/[\w./-]+\.(?:png|jpg|jpeg|svg|gif|webp)\b/gi) || [];
    assetMatches.forEach((asset) => {
      referencedAssets.add(asset);
    });
  }

  for (let index = 1; index <= 18; index += 1) {
    referencedAssets.add(`/assets/stickers/imageSticker${index}.png`);
  }

  for (const asset of referencedAssets) {
    const resolved = path.join(miniprogramDir, asset.replace(/^\//, ''));
    if (!fs.existsSync(resolved)) {
      throw new Error(`Referenced static asset does not exist: ${asset}`);
    }
    checkedAssets += 1;
  }

  return {
    pages: pages.length,
    handlers: checkedHandlers,
    wxssFiles: wxssFiles.length,
    jsFiles: jsFiles.length,
    assets: checkedAssets,
  };
}

function main() {
  const result = checkStaticIntegrity();
  console.log(
    `Static integrity OK: ${result.pages} pages, ${result.handlers} WXML handlers, ` +
      `${result.wxssFiles} WXSS files, ${result.jsFiles} runtime JS files, ${result.assets} static assets`
  );
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  checkStaticIntegrity,
  validateWxml,
  validateWxss,
  stripCommentsAndStrings,
};
