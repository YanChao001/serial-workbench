export function HostConnectionNotice({
  title,
  source,
  description,
}: {
  title: string;
  source?: string;
  description: string;
}) {
  return (
    <>
      <p className="font-semibold">{title}</p>
      {source && <p className="wrap-anywhere font-normal">{source}</p>}
      <p className="mt-1 font-normal">{description}</p>
    </>
  );
}
