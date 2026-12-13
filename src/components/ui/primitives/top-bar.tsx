"use client";

import React from "react";
import { cn } from "@/lib/cn";
import { IconButton } from "./button";
import { Menu } from "./icons";
import { useShell } from "@/components/shell/shell-context";

interface TopBarProps {
    title: React.ReactNode;
    subtitle?: React.ReactNode;
    actions?: React.ReactNode;
    /** Second row (e.g. section tabs). */
    tabs?: React.ReactNode;
    /** Third row (e.g. the job context strip). */
    banner?: React.ReactNode;
    className?: string;
    /** Measured by layouts that pin a pane under this header (its height varies with tabs/banner/wrapping). */
    headerRef?: React.Ref<HTMLElement>;
}

/** Sticky header of a content column. Includes the mobile menu button. Actions wrap to a second row on
 *  narrow screens instead of pushing Save off-screen (the title keeps a basis so it yields first). */
export function TopBar({ title, subtitle, actions, tabs, banner, className, headerRef }: TopBarProps) {
    const shell = useShell();
    return (
        <header ref={headerRef} className={cn("sticky top-0 z-20 border-b border-border bg-bg/85 backdrop-blur", className)}>
            <div className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2 md:px-6">
                {shell && <IconButton icon={Menu} aria-label="Open navigation" className="lg:hidden -ml-1" onClick={shell.openDrawer} />}
                <div className="min-w-0 flex-1 basis-40">
                    <h1 className="truncate text-lg font-semibold leading-tight text-fg">{title}</h1>
                    {subtitle && <p className="truncate text-13 text-fg-muted">{subtitle}</p>}
                </div>
                {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
            </div>
            {tabs && <div className="border-t border-border/60 px-4 md:px-6">{tabs}</div>}
            {banner}
        </header>
    );
}
