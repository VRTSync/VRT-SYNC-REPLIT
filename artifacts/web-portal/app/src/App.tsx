import Queue from "./support/Queue";
import "./support/styles.css";
import SyncHubReports from "./pages/SyncHubReports";
import { FullItem } from "./synchub/item/ItemView";
import { Route, Switch, useLocation } from "wouter";
import { PageGuard } from "./ui/PageGuard";
import Shell from "./shell/Shell";
import Dashboard from "./pages/Dashboard";
import SchedulePage from "./pages/Schedule";
import ContractEditorPage from "./pages/ContractEditor";
import SyncHubPage from "./pages/SyncHub";
import AccountPage from "./pages/Account";
import ContactsPage from "./pages/Contacts";
import DocumentsPage from "./pages/Documents";
import InvoicesPage from "./pages/Invoices";
import PeoplePage from "./pages/People";
import WaterPage from "./pages/Water";
import ReportsPage from "./pages/Reports";
import UsersPage from "./pages/Users";
import NotFound from "./pages/NotFound";

import { useMe, isStaff } from "./session";
import { lazy, Suspense } from "react";
import StaffHome from "./pages/StaffHome";
import Communities from "./pages/Communities";
import Onboarding from "./pages/Onboarding";
import "./styles/staff.css";
const CommunityView = lazy(() => import("./pages/CommunityView"));
const PropertyMap = lazy(() => import("./pages/Map"));
function App() {
  const [path] = useLocation();
  const role = useMe().data?.user.role ?? "";
  const staff = isStaff(role);
  // Portfolio and mobile accounts must not mount the app shell on a staff link.
  if (["map_creator", "client_admin", "commercial_viewer"].includes(role))
    return (
      <div className="vrt-app">
        <NotFound />
      </div>
    );
  return (
    <Shell>
      <PageGuard path={path}>
      <Switch>
        <Route path="/" component={staff ? StaffHome : Dashboard} />
        <Route path="/communities" component={staff ? Communities : NotFound} />
        <Route path="/communities/:id/onboarding">
          {({ id }) => (staff ? <Onboarding key={id} id={id} /> : <NotFound />)}
        </Route>
        <Route path="/communities/:id">
          {({ id }) =>
            staff ? (
              <Suspense fallback={<p role="status">Loading community…</p>}>
                <CommunityView key={id} id={id} />
              </Suspense>
            ) : (
              <NotFound />
            )
          }
        </Route>
        <Route path="/map"><Suspense fallback={<p role="status">Loading the map</p>}><PropertyMap /></Suspense></Route>
        <Route path="/schedule" component={SchedulePage} />
        <Route
          path="/schedule/contract/:contractId/edit"
          component={ContractEditorPage}
        />
        <Route path="/synchub/reports" component={SyncHubReports} />
        <Route path="/synchub/items/:id">
          {({ id }) => <FullItem key={id} id={id} />}
        </Route>
        <Route path="/synchub" component={SyncHubPage} />
        <Route path="/support" component={staff ? Queue : NotFound} />
        <Route path="/account" component={AccountPage} />
        <Route path="/contacts" component={ContactsPage} />
        <Route path="/documents" component={DocumentsPage} />
        <Route path="/invoices" component={InvoicesPage} />
        <Route path="/water" component={WaterPage} />
        <Route path="/reports" component={ReportsPage} />
        <Route path="/users" component={staff ? UsersPage : PeoplePage} />
        <Route component={NotFound} />
      </Switch>
      </PageGuard>
    </Shell>
  );
}

export default App;
