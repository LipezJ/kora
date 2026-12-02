import * as React from 'react';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from './drawer';

export const Sheet = Drawer;
export const SheetTrigger = DrawerTrigger;
export const SheetClose = DrawerClose;
export const SheetTitle = DrawerTitle;
export const SheetDescription = DrawerDescription;

export interface SheetContentProps extends React.ComponentProps<typeof DrawerContent> {
  side?: 'bottom' | 'right' | 'left';
}

export function SheetContent({ side: _side, ...props }: SheetContentProps) {
  return <DrawerContent {...props} />;
}
