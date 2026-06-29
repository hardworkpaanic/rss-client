import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/index.css";
import { TooltipProvider } from "./components/ui/tooltip";
import { SidebarProvider } from "./components/ui/sidebar";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
        <SidebarProvider>
            <TooltipProvider>
                <App />
            </TooltipProvider>
        </SidebarProvider>
    </React.StrictMode>,
);
