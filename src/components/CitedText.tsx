import React from 'react';

interface CitedTextProps {
  text: string;
  maxSourceIndex: number;
  onSelectCitation: (index: number) => void;
}

export const CitedText: React.FC<CitedTextProps> = ({
  text,
  maxSourceIndex,
  onSelectCitation,
}) => {
  const parts = text.split(/(\[\d+\])/g);

  return (
    <>
      {parts.map((part, idx) => {
        const match = /^\[(\d+)\]$/.exec(part);
        if (match) {
          const sourceIdx = Number(match[1]);
          if (sourceIdx >= 1 && sourceIdx <= maxSourceIndex) {
            return (
              <button
                key={`${idx}-${sourceIdx}`}
                type="button"
                onClick={() => onSelectCitation(sourceIdx)}
                title={`Jump to source [${sourceIdx}]`}
                className="inline-flex items-center align-baseline mx-0.5 px-1 py-0.2 rounded text-[11px] font-mono font-medium tabular-nums text-blue-700 bg-blue-50 hover:bg-blue-100 hover:text-blue-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                [{sourceIdx}]
              </button>
            );
          }
          return null;
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
};
