// validation.js - Phase P3 live compliance gauge
export async function loadValidationSummary() {
    try {
        const res = await fetch("/api/validation/summary");
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        const summary = data.data;

        const total = summary.total_requirements || 0;
        const counts = summary.status_counts || {};
        const validatedCount = summary.validated_requirements_count ?? ((counts["VALIDATED"] || 0) + (counts["PASSED"] || 0));

        // Update counts
        const countSim = document.getElementById("count-simulated");
        if (countSim) countSim.textContent = counts["SIMULATED"] || 0;

        const countVal = document.getElementById("count-validated");
        if (countVal) countVal.textContent = `${validatedCount}/${total}`;

        const countDes = document.getElementById("count-design");
        if (countDes) countDes.textContent = counts["DESIGN ESTIMATE"] || 0;

        const countPen = document.getElementById("count-pending");
        if (countPen) countPen.textContent = counts["PENDING"] || 0;

        const countTot = document.getElementById("count-total");
        if (countTot) countTot.textContent = total;

        const countEvi = document.getElementById("count-evidence");
        if (countEvi) {
            const linked = summary.reqs_with_evidence_link ?? summary.reqs_with_evidence ?? 0;
            const valEv = summary.validated_evidence_count ?? 0;
            const totEv = summary.total_evidence_records ?? 0;
            countEvi.textContent = `${linked}/${total} reqs (${valEv}/${totEv} ev. val.)`;
        }

        const countUnm = document.getElementById("count-unmet-critical");
        if (countUnm) countUnm.textContent = summary.unmet_critical.length;

        // Update Gauge Arc
        const gaugeArc = document.getElementById("gauge-arc");
        const gaugeText = document.getElementById("gauge-pct-text");
        if (gaugeArc && gaugeText) {
            gaugeText.textContent = `${summary.verification_coverage_pct}%`;
            // length of arc is ~251. Stroke-dasharray: <filled> <remaining>
            const fill = (summary.verification_coverage_pct / 100) * 251;
            gaugeArc.style.strokeDasharray = `${fill} 251`;
        }

        // Update Unmet Critical Panel
        const unmetPanel = document.getElementById("unmet-critical-panel");
        const unmetList = document.getElementById("unmet-critical-list");
        if (unmetPanel && unmetList) {
            if (summary.unmet_critical.length > 0) {
                unmetPanel.style.display = "block";
                unmetList.innerHTML = summary.unmet_critical.map(req => 
                    `<div style="margin-bottom:0.25rem;"><strong>${req.req_id} (${req.name}):</strong> Status is ${req.status} (Threshold: ${req.threshold})</div>`
                ).join("");
            } else {
                unmetPanel.style.display = "none";
                unmetList.innerHTML = "";
            }
        }
    } catch (err) {
        console.error("Failed to load validation summary:", err);
    }
}

// Bind to window for onclick
window.loadValidationSummary = loadValidationSummary;
