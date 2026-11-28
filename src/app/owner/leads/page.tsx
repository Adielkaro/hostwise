"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";

export default function OwnerLeadsPage() {
  const router = useRouter();
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }

      const { data: owner } = await supabase.from("property_owners").select("property_id").eq("id", user.id).single();
      if (!owner?.property_id) { setLoading(false); return; }

      const { data: leadsData } = await supabase
        .from("conversations")
        .select("*")
        .eq("property_id", owner.property_id)
        .order("created_at", { ascending: false });

      if (leadsData) setLeads(leadsData);
      setLoading(false);
    }
    load();
  }, [router]);

  const filtered = leads.filter((l) => {
    const d = new Date(l.created_at);
    if (fromDate && d < new Date(fromDate)) return false;
    if (toDate && d > new Date(toDate)) return false;
    return true;
  });

  const total = filtered.length;
  const inProcess = filtered.filter((l) => !["approved", "rejected"].includes(l.status)).length;
  const closed = filtered.filter((l) => l.status === "approved").length;
  const notRelevant = filtered.filter((l) => l.status === "rejected").length;

  const reasonStats: Record<string, number> = {};
  filtered.forEach((l) => {
    if (l.close_reason) reasonStats[l.close_reason] = (reasonStats[l.close_reason] || 0) + 1;
  });

  const cardStyle = { background: "rgba(30,30,30,0.85)", border: "1px solid #333", backdropFilter: "blur(8px)" };

  if (loading) return <div className="min-h-screen flex items-center justify-center" style={{ background: "#0f0f0f", color: "#888" }}>טוען...</div>;

  return (
    <div className="min-h-screen relative" dir="rtl">
      <div className="absolute inset-0" style={{ backgroundImage: "url('https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=1920')", backgroundSize: "cover", backgroundPosition: "center" }} />
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.55)" }} />

      <div className="relative z-10 p-6">
        <div className="max-w-5xl mx-auto">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="text-2xl font-bold" style={{ color: "#fff" }}>כל הלידים</h1>
              <p style={{ color: "#aaa" }}>{total} לידים</p>
            </div>
            <div className="flex gap-3">
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-3 py-2 rounded-lg text-sm" style={{ background: "rgba(40,40,40,0.8)", border: "1px solid #444", color: "#fff" }} />
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-3 py-2 rounded-lg text-sm" style={{ background: "rgba(40,40,40,0.8)", border: "1px solid #444", color: "#fff" }} />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-4 mb-6">
            <div className="p-5 rounded-2xl text-center" style={cardStyle}>
              <p className="text-3xl font-bold" style={{ color: "#fff" }}>{total}</p>
              <p className="text-sm mt-1" style={{ color: "#aaa" }}>סה"כ</p>
            </div>
            <div className="p-5 rounded-2xl text-center" style={cardStyle}>
              <p className="text-3xl font-bold" style={{ color: "#f59e0b" }}>{inProcess}</p>
              <p className="text-sm mt-1" style={{ color: "#aaa" }}>בתהליך</p>
            </div>
            <div className="p-5 rounded-2xl text-center" style={cardStyle}>
              <p className="text-3xl font-bold" style={{ color: "#10b981" }}>{closed}</p>
              <p className="text-sm mt-1" style={{ color: "#aaa" }}>נסגרו</p>
            </div>
            <div className="p-5 rounded-2xl text-center" style={cardStyle}>
              <p className="text-3xl font-bold" style={{ color: "#ef4444" }}>{notRelevant}</p>
              <p className="text-sm mt-1" style={{ color: "#aaa" }}>לא רלוונטיים</p>
            </div>
          </div>

          {Object.keys(reasonStats).length > 0 && (
            <div className="mb-6 p-5 rounded-2xl" style={cardStyle}>
              <h3 className="font-semibold mb-4" style={{ color: "#d4af37" }}>סיבות לאי-סגירה</h3>
              <div className="flex flex-wrap gap-3">
                {Object.entries(reasonStats).map(([reason, count]) => (
                  <div key={reason} className="px-4 py-3 rounded-xl" style={{ background: "rgba(239,68,68,0.15)", border: "1px solid rgba(239,68,68,0.3)" }}>
                    <span className="font-bold" style={{ color: "#ef4444" }}>{count}</span>
                    <span className="text-sm mr-2" style={{ color: "#aaa" }}>{reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl p-5" style={cardStyle}>
            {filtered.length === 0 ? (
              <p className="text-center py-12" style={{ color: "#888" }}>אין לידים</p>
            ) : (
              <div className="space-y-3">
                {filtered.map((lead) => (
                  <div key={lead.id} className="p-4 rounded-xl flex justify-between items-center" style={{ background: "rgba(20,20,20,0.5)", border: "1px solid #333" }}>
                    <div>
                      <p className="font-medium" style={{ color: "#fff" }}>{lead.name || "ללא שם"}</p>
                      <p className="text-sm" style={{ color: "#aaa" }}>{lead.phone}</p>
                      <p className="text-xs" style={{ color: "#666" }}>{new Date(lead.created_at).toLocaleDateString("he-IL")}</p>
                    </div>
                    <div className="text-left">
                      <span className="px-3 py-1 rounded-full text-xs" style={{
                        background: lead.status === "approved" ? "rgba(16,185,129,0.2)" : lead.status === "rejected" ? "rgba(239,68,68,0.2)" : "rgba(245,158,11,0.2)",
                        color: lead.status === "approved" ? "#10b981" : lead.status === "rejected" ? "#ef4444" : "#f59e0b"
                      }}>
                        {lead.status === "approved" ? "אושר" : lead.status === "rejected" ? "נדחה" : "בתהליך"}
                      </span>
                      {lead.close_reason && <p className="text-xs mt-1" style={{ color: "#ef4444" }}>{lead.close_reason}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}