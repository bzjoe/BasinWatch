/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import {
  GeocodingResult,
  parseCoordinateInput,
  searchLocations,
} from '../lib/geocoding';

interface LocationSearchBarProps {
  onSelectLocation: (lat: number, lon: number, label: string, source: string) => void;
  placeholder?: string;
  compact?: boolean;
  autoFocus?: boolean;
  onEscape?: () => void;
}

export const LocationSearchBar: React.FC<LocationSearchBarProps> = ({
  onSelectLocation,
  placeholder = 'Search address, city, or lat, lon…',
  compact = false,
  autoFocus = false,
  onEscape,
}) => {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<GeocodingResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    // Fast path for direct coordinates
    const direct = parseCoordinateInput(trimmed);
    if (direct) {
      setResults([]);
      setError(null);
      setOpen(false);
      onSelectLocation(
        direct.lat,
        direct.lon,
        `${direct.lat.toFixed(6)}, ${direct.lon.toFixed(6)}`,
        'Direct Coordinates',
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    setOpen(true);

    try {
      const hits = await searchLocations(trimmed, controller.signal);
      setResults(hits);
      if (hits.length === 0) {
        setError('No matches found. Try a US address, city, or decimal lat, lon.');
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Geocoding service unavailable. Enter decimal lat, lon directly.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  };

  const handlePick = (item: GeocodingResult) => {
    setQuery(item.label);
    setOpen(false);
    setResults([]);
    setError(null);
    onSelectLocation(item.lat, item.lon, item.label, item.source);
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setQuery('');
    setResults([]);
    setError(null);
    setOpen(false);
  };

  return (
    <div className="relative w-full">
      <form onSubmit={handleSubmit} className="flex items-center gap-1">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#A6C0D6]" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (error) setError(null);
            }}
            placeholder={placeholder}
            aria-label="Search address or coordinates"
            autoFocus={autoFocus}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && onEscape) {
                e.preventDefault();
                onEscape();
              }
            }}
            className={`w-full rounded-sm border border-[#D0DCE5] bg-white pr-7 pl-8 text-[#0F172A] placeholder:text-[#64748B] focus:border-[#00A8E8] focus:outline-none dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8] dark:placeholder:text-[#7896B2] ${
              compact ? 'py-1 text-[11px]' : 'py-1.5 text-xs'
            }`}
          />
          {query && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] dark:text-[#8DA9C4] dark:hover:text-[#E6F1F8]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className={`flex shrink-0 items-center gap-1 rounded-sm bg-[#0077B6] font-medium text-white transition-colors hover:bg-[#00A8E8] hover:text-[#0B1F33] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#00A8E8] dark:text-[#0B1F33] dark:hover:bg-[#64B5F6] ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
          }`}
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span>Go</span>}
        </button>
      </form>

      {/* Results / error dropdown */}
      {open && (results.length > 0 || error) && (
        <div className="absolute right-0 left-0 z-40 mt-1 max-h-60 overflow-y-auto rounded-sm border border-[#D0DCE5] bg-white shadow-sm dark:border-[#284D6E] dark:bg-[#0B1F33]">
          {error && (
            <div className="px-2.5 py-2 text-[11px] text-[#DC2626] dark:text-amber-400">
              {error}
            </div>
          )}
          {results.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handlePick(item)}
              className="flex w-full items-start gap-2 border-b border-[#EAF0F5] px-2.5 py-2 text-left last:border-b-0 hover:bg-[#F3F7FA] dark:border-[#183652] dark:hover:bg-[#132D46]"
            >
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00A8E8]" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] font-medium text-[#0F172A] dark:text-[#E6F1F8]">
                  {item.label}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[9.5px] text-[#64748B] tabular-nums dark:text-[#A6C0D6]">
                  <span>
                    {item.lat.toFixed(6)}, {item.lon.toFixed(6)}
                  </span>
                  <span>{item.source}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
