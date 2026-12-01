export function HostConnectionNotice({
  busy,
  title,
  description,
}: {
  busy: boolean;
  title: string;
  description: string;
}) {
  return (
    <div role={busy ? "status" : "alert"}>
      <p className="font-semibold">{title}</p>
      <p className="mt-1 font-normal">{description}</p>
    </div>
  );
}
