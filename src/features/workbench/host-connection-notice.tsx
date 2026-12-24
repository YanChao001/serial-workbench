export function HostConnectionNotice({
  busy,
  title,
  source,
  description,
}: {
  busy: boolean;
  title: string;
  source?: string;
  description: string;
}) {
  return (
    <div role={busy ? "status" : "alert"}>
      <p className="font-semibold">{title}</p>
      {source && <p className="wrap-anywhere font-normal">{source}</p>}
      <p className="mt-1 font-normal">{description}</p>
    </div>
  );
}
