import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Exchange } from "./exchange/exchange";

/** The page's one island: the exchange, with its React Query client. */
export function App() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } }));
  return (
    <QueryClientProvider client={client}>
      <Exchange />
    </QueryClientProvider>
  );
}
