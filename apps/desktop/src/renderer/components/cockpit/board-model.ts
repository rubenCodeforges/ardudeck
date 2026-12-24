import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { usePickedBoards } from '../companion/esp32-boards';
import { cockpitBoardId, type CockpitBoard } from './cockpit-model';

/** The board model the user picked: for this very board, for it as an instrument display, or for its chip. */
export function useBoardModel(board: CockpitBoard | undefined, mac: string | undefined): string | undefined {
  const id = mac?.toLowerCase(); const own = usePickedBoards((s) => (id ? s.own[id] : undefined)); const picked = usePickedBoards((s) => (board ? s.picked[board.chip] : undefined));
  const asDisplay = useInstrumentDisplayStore((s) => (id ? s.displays.find((d) => d.id.toLowerCase() === id)?.config.screen?.board : undefined));
  return board && cockpitBoardId(board, own, asDisplay, picked);
}
