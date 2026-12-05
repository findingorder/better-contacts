import { useLayoutEffect, useRef, useState, type RefObject } from "react";

type CardLayout = {
  count: number;
  positions: Map<HTMLButtonElement, DOMRect>;
  anchor?: { card: HTMLButtonElement; viewportTop: number };
  drawerDismissed: boolean;
};

export function cardRowGap(scrollport: HTMLElement) {
  return parseFloat(getComputedStyle(scrollport).scrollPaddingBlockStart) || 0;
}

export function updateCardSnapPadding(scrollport: HTMLElement, grid: HTMLElement) {
  const lastCard = grid.lastElementChild;
  // Allow the last row to align at the top without adding scroll space to short grids.
  const padding = lastCard instanceof HTMLButtonElement && grid.offsetHeight > scrollport.clientHeight
    ? Math.max(0, scrollport.clientHeight - lastCard.offsetHeight - cardRowGap(scrollport))
    : 0;
  scrollport.style.setProperty("--card-snap-padding", `${padding}px`);
}

function isInView(top: number, bottom: number, viewport: DOMRect) {
  return bottom > viewport.top && top < viewport.bottom;
}

function placeholderCountFor(grid: HTMLElement, selectedIndex: number, drawerLeft: number, currentCount: number) {
  const style = getComputedStyle(grid);
  const columns = style.gridTemplateColumns.split(/\s+/).map(parseFloat);
  if (columns.length < 2 || columns.some((column) => !Number.isFinite(column))) return 0;

  const firstLeft = grid.getBoundingClientRect().left + parseFloat(style.paddingLeft);
  const firstRight = firstLeft + columns[0];
  if (firstRight > drawerLeft + 0.5) return 0;

  const gap = parseFloat(style.columnGap);
  function columnFits(index: number) {
    const right = firstLeft + columns.slice(0, index + 1).reduce((width, column) => width + column, 0) + index * gap;
    return right <= drawerLeft + 0.5;
  }

  const selectedColumn = selectedIndex % columns.length;
  const displayedColumn = (selectedColumn + currentCount) % columns.length;
  if (currentCount < columns.length && columnFits(displayedColumn)) return currentCount;

  // Once the card is covered, the next available position is the first column of the next row.
  return columnFits(selectedColumn) ? 0 : columns.length - selectedColumn;
}

function revealCard(scrollport: HTMLElement, cards: NodeListOf<HTMLButtonElement>, selected: HTMLButtonElement) {
  const gap = cardRowGap(scrollport);
  const selectedTop = selected.offsetTop - gap;
  const minimumTop = selected.offsetTop + selected.offsetHeight + gap - scrollport.clientHeight;
  const currentTop = scrollport.scrollTop;
  if (currentTop >= minimumTop && currentTop <= selectedTop) return;

  const firstFittingRow = Array.from(cards).find((card) => card.offsetTop - gap >= minimumTop);
  const firstFittingTop = firstFittingRow ? firstFittingRow.offsetTop - gap : selectedTop;
  scrollport.scrollTop = currentTop > selectedTop ? selectedTop : Math.min(selectedTop, firstFittingTop);
}

export function useCardDrawerLayout(scrollRef: RefObject<HTMLDivElement | null>, active: boolean, selectedIndex: number) {
  const [placeholderCount, setPlaceholderCount] = useState(0);
  const pendingLayout = useRef<CardLayout | undefined>(undefined);
  const rearrangedCard = useRef<HTMLButtonElement | undefined>(undefined);
  const animations = useRef<Animation[]>([]);

  useLayoutEffect(() => () => {
    for (const animation of animations.current) animation.cancel();
  }, []);

  useLayoutEffect(() => {
    if (!active) {
      pendingLayout.current = undefined;
      rearrangedCard.current = undefined;
      for (const animation of animations.current) animation.cancel();
      animations.current = [];
      if (placeholderCount) setPlaceholderCount(0);
      return;
    }

    const previous = pendingLayout.current;
    const scrollport = scrollRef.current;
    const grid = scrollport?.querySelector<HTMLElement>(".contact-card-grid");
    if (!previous || previous.count !== placeholderCount || !scrollport || !grid) return;
    pendingLayout.current = undefined;
    for (const animation of animations.current) animation.cancel();
    animations.current = [];

    updateCardSnapPadding(scrollport, grid);
    const cards = grid.querySelectorAll<HTMLButtonElement>(".contact-card");
    const viewport = scrollport.getBoundingClientRect();
    const selected = cards[selectedIndex];
    const oldSelection = previous.positions.get(selected);
    const anchor = previous.anchor;
    if (previous.drawerDismissed && anchor && grid.contains(anchor.card)) {
      scrollport.scrollTop = anchor.card.offsetTop - anchor.viewportTop;
    } else if (placeholderCount && anchor?.card === selected && oldSelection && isInView(oldSelection.top, oldSelection.bottom, viewport)) {
      // Compensate for the row wrap before measuring the animation's final positions.
      scrollport.scrollTop = selected.offsetTop - anchor.viewportTop;
      revealCard(scrollport, cards, selected);
      rearrangedCard.current = selected;
    }
    if (!placeholderCount) rearrangedCard.current = undefined;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const card of cards) {
      const before = previous.positions.get(card);
      if (!before) continue;
      const after = card.getBoundingClientRect();
      if (!isInView(before.top, before.bottom, viewport) && !isInView(after.top, after.bottom, viewport)) continue;
      const x = before.left - after.left;
      const y = before.top - after.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;

      animations.current.push(card.animate([
        { transform: `translate(${x}px, ${y}px)` },
        { transform: "translate(0, 0)" },
      ], { duration: 240, easing: "cubic-bezier(.2,.75,.25,1)" }));
    }
  }, [active, placeholderCount, scrollRef, selectedIndex]);

  useLayoutEffect(() => {
    const scrollport = scrollRef.current;
    const grid = scrollport?.querySelector<HTMLElement>(".contact-card-grid");
    const workspace = grid?.closest<HTMLElement>(".contacts-workspace");
    if (!active || !scrollport || !grid || !workspace) return;

    const drawer = workspace.querySelector<HTMLElement>(".contact-drawer");
    const update = () => {
      const cards = grid.querySelectorAll<HTMLButtonElement>(".contact-card");
      const selected = cards[selectedIndex];
      const viewport = scrollport.getBoundingClientRect();
      const selectedBounds = selected?.getBoundingClientRect();
      const visible = selectedBounds && isInView(selectedBounds.top, selectedBounds.bottom, viewport);
      // Measure the drawer's resting edge, even while its entrance animation is running.
      const drawerLeft = drawer ? workspace.getBoundingClientRect().right - drawer.offsetWidth : viewport.right;
      const count = drawer && selected && (visible || placeholderCount > 0) ? placeholderCountFor(grid, selectedIndex, drawerLeft, placeholderCount) : 0;
      if (count === placeholderCount) return;

      const positions = new Map(Array.from(cards, (card) => [card, card.getBoundingClientRect()]));
      const drawerDismissed = !drawer;
      const card = drawerDismissed ? rearrangedCard.current : selected;
      const anchor = card && positions.has(card) ? { card, viewportTop: card.offsetTop - scrollport.scrollTop } : undefined;
      pendingLayout.current = { count, positions, anchor, drawerDismissed };
      setPlaceholderCount(count);
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(grid);
    if (drawer) observer.observe(drawer);
    return () => observer.disconnect();
  }, [active, placeholderCount, scrollRef, selectedIndex]);

  return placeholderCount;
}
