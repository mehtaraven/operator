import { Link, Outlet, RouteObject, createBrowserRouter, useLocation } from "react-router-dom";
import { features } from "./features/registry";
import { useTheme } from "./lib/useTheme";
import { Empty } from "./ui/Status";

/** Same logo file the developer portal uses (copied into /public). */
const LOGO = `${import.meta.env.BASE_URL}main-logo.png`;

function Navbar() {
    const [theme, toggleTheme] = useTheme();
    const { pathname } = useLocation();
    return (
        <header className="navbar">
            <Link to="/" className="navbar-brand" aria-label="Pixel Operator home">
                <img src={LOGO} alt="Paymentus" />
                <span>Operator</span>
            </Link>
            <nav aria-label="Main" className="navbar-items">
                {features.flatMap((feature) =>
                    feature.nav.map((item) => (
                        <Link
                            key={`${feature.id}:${item.path}`}
                            to={item.path}
                            className="nav-link"
                            aria-current={(item.matches ? item.matches(pathname) : pathname === item.path) ? "page" : undefined}
                        >
                            {item.label}
                        </Link>
                    )),
                )}
            </nav>
            <div className="navbar-end">
                <button type="button" className="btn" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
                    {theme === "dark" ? "☀ Light" : "☾ Dark"}
                </button>
            </div>
        </header>
    );
}

function Footer() {
    return (
        <footer className="footer">
            <div>Copyright © {new Date().getFullYear()} Paymentus Corporation, All Rights Reserved.</div>
            <div>11605 North Community House Road | Suite 300</div>
            <div>Charlotte, North Carolina, 28277</div>
        </footer>
    );
}

function Shell() {
    return (
        <div className="app">
            <Navbar />
            <main className="content">
                <Outlet />
            </main>
            <Footer />
        </div>
    );
}

function NotFound() {
    return (
        <Empty title="Page not found">
            <Link to="/">Back to E2E runs</Link>
        </Empty>
    );
}

export const routes: RouteObject[] = [
    {
        element: <Shell />,
        children: [...features.flatMap((feature) => feature.routes), { path: "*", element: <NotFound /> }],
    },
];

/** Vite's `base` (/operator/home/) is the router basename, so links stay relative to the app. */
export const createRouter = () => createBrowserRouter(routes, { basename: import.meta.env.BASE_URL.replace(/\/$/, "") });
