export function Footer() {
    return (
        <footer className="w-screen p-4 absolute bottom-0 font-sans">
            <div className="flex w-4/5 relative items-center justify-start gap-2 flex-col sm:flex-row text-[12.5px]">
                <div className=" text-gray-300 bg-black/65 px-2 py-1 rounded-md flex flex-row gap-2 justify-center items-center">
                    <p className="">&copy; {new Date().getFullYear()}</p>
                    <a
                        href="https://mjanglin.com"
                        className="underline underline-offset-3 hover:text-blue-400/75"
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="mjanglin.com"
                    >
                        MJ Anglin
                    </a>
                </div>
                <div className="flex flex-row gap-4 bg-black/65 px-2 py-1 rounded-md justify-center items-center">
                    <a
                        href="https://github.com/clxrityy"
                        className="underline underline-offset-3 flex flex-row gap-2 items-center hover:text-orange-600/75"
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="GitHub | @clxrityy"
                    >
                        <svg
                            aria-label="GitHub"
                            xmlns="http://www.w3.org/2000/svg"
                            width="20"
                            height="20"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="lucide lucide-github-icon lucide-github invert"
                        >
                            <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                            <path d="M9 18c-4.51 2-5-2-7-2" />
                        </svg>
                    </a>
                </div>
            </div>
        </footer>
    );
}
