import { Suspense } from "react";
import { desktopApps } from "../utils/desktopApps";
import { AppButton } from "./AppButton";
import { Footer } from "./Footer";
import { Skeleton } from "./Skeleton";

export function Desktop() {
    return (
        <div className="retro-desktop-bg min-h-screen w-full flex flex-wrap items-start p-8 relative flex-col">
            <div className="desktop-icons flex flex-wrap">
                {desktopApps.map((app) => (
                    <Suspense
                        key={app.name}
                        fallback={
                            <Skeleton
                                width="64px"
                                height="80px"
                                borderRadius="8px"
                                className="m-4"
                            />
                        }
                    >
                        <AppButton app={app} />
                    </Suspense>
                ))}
            </div>
            <Footer />
        </div>
    );
}
