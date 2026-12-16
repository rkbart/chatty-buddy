// PDF/DOCX parsers are optional dependencies, loaded only when such a file is indexed.
async function load<T>(name: string, importer: () => Promise<{ default: T }>): Promise<T> {
  try {
    return (await importer()).default;
  } catch {
    throw new Error(`Install "${name}" to index this file type: npm install ${name}`);
  }
}

export interface ParsedDocument {
  content: string;
  metadata: {
    filename: string;
    type: string;
    size: number;
    parsedAt: Date;
  };
}

export async function parseDocument(file: Buffer, filename: string): Promise<ParsedDocument> {
  const ext = filename.split('.').pop()?.toLowerCase();

  let content: string;

  switch (ext) {
    case 'pdf': {
      // lib path: the package index runs a debug self-test when loaded from ESM
      const pdfParse = await load<(b: Buffer) => Promise<{ text: string }>>('pdf-parse', () =>
        // @ts-ignore untyped optional dependency
        import('pdf-parse/lib/pdf-parse.js')
      );
      const pdfData = await pdfParse(file);
      content = pdfData.text;
      break;
    }
    case 'docx': {
      const mammoth = await load<{ extractRawText(o: { buffer: Buffer }): Promise<{ value: string }> }>(
        'mammoth',
        () => import('mammoth')
      );
      const docxData = await mammoth.extractRawText({ buffer: file });
      content = docxData.value;
      break;
    }
    case 'txt':
    case 'md': {
      content = file.toString('utf-8');
      break;
    }
    case 'html': {
      content = file
        .toString('utf-8')
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      break;
    }
    case 'csv': {
      content = file.toString('utf-8');
      break;
    }
    default:
      throw new Error(`Unsupported file type: ${ext}`);
  }

  return {
    content,
    metadata: {
      filename,
      type: ext || 'unknown',
      size: file.length,
      parsedAt: new Date(),
    },
  };
}

export function isSupportedFile(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase();
  return ['pdf', 'docx', 'txt', 'md', 'html', 'csv'].includes(ext || '');
}
