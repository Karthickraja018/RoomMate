import { Brand } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="landing min-h-dvh">
      <header className="wrap py-4"><Brand /></header>
      <main className="wrap pt-4 pb-12 sm:pt-12">
        <div className="panel mx-auto max-w-md sm:p-8">{children}</div>
      </main>
    </div>
  );
}
