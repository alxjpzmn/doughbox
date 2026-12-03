import { useLocation } from "wouter";
import { Tabs } from "@doughbox/design-system";
import Portfolio from "@/pages/dashboard/portfolio";
import Performance from "@/pages/dashboard/performance";
import Positions from "@/pages/dashboard/positions";
import Timeline from "@/pages/dashboard/timeline";
import Assets from "@/pages/dashboard/assets";

const Overview = () => {
  const [location] = useLocation();
  return (
    <Tabs
      label="Portfolio sections"
      defaultValue={location.endsWith("/performance") ? "performance" : "portfolio"}
      keepMounted
      items={[
        { id: "portfolio", label: "Summary", content: <Portfolio /> },
        { id: "performance", label: "Performance", content: <Performance /> },
        {
          id: "holdings",
          label: "Holdings",
          content: (
            <Tabs label="Holdings sections" defaultValue="imported" keepMounted items={[
              { id: "imported", label: "Imported", content: <Positions /> },
              { id: "manual", label: "Manual", content: <Assets /> },
            ]} />
          ),
        },
        { id: "timeline", label: "Timeline", content: <Timeline /> },
      ]}
    />
  );
};

export default Overview;
