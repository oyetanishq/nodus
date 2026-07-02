export default function Header() {
    return (
        <header className="w-full flex justify-center items-center py-8 sm:py-10 px-3 sm:px-5 md:px-8">
            <a href="/" className="inline-flex opacity-90 hover:opacity-100 transition-opacity">
                <img src="/title.png" alt="Nodus" className="h-10 sm:h-12" />
            </a>
        </header>
    );
}
