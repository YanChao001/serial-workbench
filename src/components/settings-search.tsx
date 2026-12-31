import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import {
  focusSetting,
  searchSettings,
  SETTINGS_SEARCH_ENTRIES,
} from "@/commands/settings-search";
import { navigateSearchResults } from "@/commands/navigate-search-results";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isImeKey, isInitialShortcutPress } from "@/commands/shortcuts";
import { useQueryInput, useQueryScroll } from "@/hooks/use-query-input";
import { useI18n } from "@/providers/i18n";
import { isTauri } from "@/lib/tauri";

export function SettingsSearch({
  inputRef,
}: {
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const { inputProps, composing } = useQueryInput(query, setQuery);
  const [params] = useSearchParams();
  const { key: locationKey } = useLocation();
  const desktop = isTauri();
  const results = useMemo(
    () => searchSettings(query, t, desktop),
    [query, t, desktop],
  );
  const id = useId();
  const open = Boolean(query.trim());
  const localInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localInput;
  const anchor = useRef<HTMLDivElement>(null);
  const { ref: resultsRef, list: resultList } =
    useQueryScroll<HTMLUListElement>(query);
  const requested = params.get("focus");
  const section = params.get("section");
  useEffect(() => {
    if (requested === "search") {
      setQuery("");
      const main = input.current?.closest("main");
      if (main) main.scrollTop = 0;
      input.current?.focus({ preventScroll: true });
      return;
    }
    const entry = SETTINGS_SEARCH_ENTRIES.find(
      (item) => item.id === requested && (!item.desktopOnly || desktop),
    );
    if (entry) focusSetting(entry.anchor);
    else if (section === "desktop") focusSetting("settings-desktop");
    else if (section === "updates") focusSetting("settings-updates");
    else if (section === "recovery") focusSetting("settings-recovery");
  }, [requested, section, locationKey, desktop, input]);
  function navigate(
    event: React.KeyboardEvent<HTMLInputElement | HTMLUListElement>,
  ) {
    guardActionEnter(event);
    navigateSearchResults(event, input.current, resultList.current, "first");
  }
  // 弹层在输入框之前收到 Esc。两处都要拦住重复按键和输入法取消。
  function clearSearch(event: KeyboardEvent) {
    if (composing || !isInitialShortcutPress(event)) {
      event.preventDefault();
      return;
    }
    setQuery("");
    input.current?.focus({ preventScroll: true });
  }
  function chooseSetting(target: string) {
    focusSetting(target);
    setQuery("");
  }

  return (
    <Popover
      modal={false}
      open={open}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
    >
      <PopoverAnchor asChild>
        <div ref={anchor} className="relative">
          <SearchIcon
            className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={input}
            type="search"
            {...inputProps}
            aria-label={t("settings.search")}
            aria-haspopup="dialog"
            aria-controls={open ? `${id}-results` : undefined}
            aria-describedby={open ? id : undefined}
            placeholder={t("settings.searchPlaceholder")}
            className="pl-9"
            onKeyDown={(event) => {
              if (event.key === "Escape") clearSearch(event.nativeEvent);
              else if (!composing && !isImeKey(event.nativeEvent))
                navigate(event);
            }}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        id={`${id}-results`}
        align="start"
        aria-label={t("settings.search")}
        layout="choices"
        className="settings-search-results gap-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (
            event.target instanceof Node &&
            anchor.current?.contains(event.target)
          )
            event.preventDefault();
        }}
        onEscapeKeyDown={clearSearch}
      >
        <p
          id={id}
          role="status"
          className="flex flex-wrap justify-between gap-x-2 px-2 py-1 text-xs text-muted-foreground"
        >
          {results.length ? (
            <>
              <span>
                {results.length === 1
                  ? t("settings.searchSingle")
                  : t("settings.searchResults", { count: results.length })}
              </span>
              <span>{t("settings.searchNavigation")}</span>
            </>
          ) : (
            t("settings.searchEmpty")
          )}
        </p>
        <ul
          ref={resultsRef}
          data-slot="search-viewport"
          onKeyDown={navigate}
          className="max-h-60 overflow-y-auto overscroll-contain"
        >
          {results.map((entry) => (
            <li key={entry.id}>
              <Button
                variant="ghost"
                className="h-auto w-full justify-start whitespace-normal px-2 py-2 text-left"
                onClick={() => chooseSetting(entry.anchor)}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="wrap-anywhere">{t(entry.labelKey)}</span>
                  {entry.descriptionKey ? (
                    <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
                      {t(entry.descriptionKey)}
                    </span>
                  ) : null}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
