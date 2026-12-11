/**
 * The language picker, shaped like Twitch's: one button, a search field, and
 * every language in its own name. A long list is hard to read as a plain
 * dropdown, and a stream's language is worth finding in one word.
 */
import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SPEECH_LANGUAGES } from '@/lib/live/keywords';
import { cn } from '@/lib/utils';

interface LanguagePickerProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
}

export function LanguagePicker({ value, onChange, id }: LanguagePickerProps) {
  const [open, setOpen] = useState(false);
  const current = SPEECH_LANGUAGES.find((language) => language.value === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label="Language the stream speaks"
          className="h-9 w-full justify-between text-xs sm:w-72"
        >
          <span className="truncate">{current ? current.label : 'Pick a language'}</span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search languages…" />
          <CommandList>
            <CommandEmpty>No language found.</CommandEmpty>
            <CommandGroup>
              {SPEECH_LANGUAGES.map((language) => (
                <CommandItem
                  key={language.value}
                  value={`${language.label} ${language.value}`}
                  onSelect={() => {
                    onChange(language.value);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn(
                      'mr-2 h-3.5 w-3.5',
                      value === language.value ? 'opacity-100' : 'opacity-0',
                    )}
                  />
                  <span className="truncate">{language.label}</span>
                  <span className="ml-auto pl-2 text-[10px] text-muted-foreground">
                    {language.value}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
