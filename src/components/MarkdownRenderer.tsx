import React from 'react';

interface MarkdownRendererProps {
  content: string;
  variant?: 'prose' | 'compact';
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[#F4F1EA]">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      return (
        <em key={idx} className="italic text-[#DDD7CB]">
          {token.slice(1, -1)}
        </em>
      );
    }
    if (token.startsWith('`') && token.endsWith('`')) {
      return (
        <code key={idx} className="font-mono text-[0.9em] text-[#D4A359] bg-[#1D2026] px-1.5 py-0.5 rounded">
          {token.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content, variant = 'prose' }) => {
  const lines = (content || '').split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul
        key={`ul-${keyPrefix}`}
        className={`list-disc pl-5 space-y-1.5 ${variant === 'prose' ? 'my-4 text-[15px] leading-relaxed text-[#D8D4CC]' : 'my-2.5 text-[13.5px] leading-relaxed text-[#CFCBC2]'}`}
      >
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(idx);
      return;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      flushList(idx);
      blocks.push(<hr key={`hr-${idx}`} className="my-6 border-[#262A32]" />);
      return;
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2).trim());
      return;
    }

    flushList(idx);

    if (line.startsWith('# ')) {
      blocks.push(
        <h1
          key={`h1-${idx}`}
          className={`font-editorial font-semibold text-[#F5F2EB] tracking-tight ${variant === 'prose' ? 'text-2xl mt-2 mb-5' : 'text-lg mt-2 mb-3'}`}
        >
          {renderInline(line.slice(2).trim())}
        </h1>
      );
      return;
    }

    if (line.startsWith('## ')) {
      blocks.push(
        <h2
          key={`h2-${idx}`}
          className={`font-editorial font-semibold text-[#EFECE4] tracking-tight ${variant === 'prose' ? 'text-xl mt-7 mb-3' : 'text-base mt-5 mb-2'}`}
        >
          {renderInline(line.slice(3).trim())}
        </h2>
      );
      return;
    }

    if (line.startsWith('### ') || line.startsWith('#### ')) {
      const cleaned = line.replace(/^#{3,4}\s+/, '');
      blocks.push(
        <h3
          key={`h3-${idx}`}
          className={`font-semibold text-[#D4A359] ${variant === 'prose' ? 'text-base mt-5 mb-2' : 'text-sm mt-4 mb-1.5'}`}
        >
          {renderInline(cleaned)}
        </h3>
      );
      return;
    }

    blocks.push(
      <p
        key={`p-${idx}`}
        className={
          variant === 'prose'
            ? 'mb-4 text-[15.5px] leading-[1.82] text-[#DDD9D0] max-w-[70ch]'
            : 'mb-2.5 text-[13.5px] leading-[1.68] text-[#CFCCC4]'
        }
      >
        {renderInline(line)}
      </p>
    );
  });

  flushList(lines.length);

  return <div>{blocks}</div>;
};
