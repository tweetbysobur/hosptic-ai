import RegisterPanel from "@/components/auth/RegisterPanel";

export const metadata = { title: "Get started" };

// `?start=create` or `?start=join` opens that path directly; otherwise the visitor chooses.
export default async function RegisterPage({ searchParams }) {
  const params = await searchParams;
  return <RegisterPanel initialStep={typeof params?.start === "string" ? params.start : "choose"} />;
}
