import { HelpCircle, PackageX, RefreshCcw, Undo2, type LucideIcon } from 'lucide-react';
import type { ActionType } from '@/lib/api-types';

export const ACTION_ICON: Record<ActionType, LucideIcon> = {
  REFUND: Undo2,
  CANCEL: PackageX,
  REPLACEMENT: RefreshCcw,
  ESCALATE: HelpCircle,
};
