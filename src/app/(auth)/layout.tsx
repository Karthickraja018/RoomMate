import { Brand } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="landing min-h-screen">
      <header className="wrap py-5"><Brand /></header>
      <main className="wrap py-10 sm:py-16">
        <div className="panel mx-auto max-w-md sm:p-8">{children}</div>
      </main>
    </div>
  );
}
