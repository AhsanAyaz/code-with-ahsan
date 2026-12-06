import EventManageClient from "@/components/admin/events/EventManageClient";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ManageAdminEventPage({ params }: PageProps) {
  const { id } = await params;
  return <EventManageClient eventId={id} />;
}
