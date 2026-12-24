import SyncHubReports from "./pages/SyncHubReports";
import { FullItem } from "./synchub/item/ItemView";
import { Route, Switch } from "wouter";
import Shell from "./shell/Shell";
import Dashboard from "./pages/Dashboard";
import SchedulePage from "./pages/Schedule";
import ContractEditorPage from "./pages/ContractEditor";
import SyncHubPage from "./pages/SyncHub";
import UsersPage from "./pages/Users";
import NotFound from "./pages/NotFound";

function App() {
  return (
    <Shell>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/schedule" component={SchedulePage} />
        <Route path="/schedule/contract/:contractId/edit" component={ContractEditorPage} />
        <Route path="/synchub/reports" component={SyncHubReports} />
        <Route path="/synchub/items/:id">{({id}) => <FullItem key={id} id={id} />}</Route>
        <Route path="/synchub" component={SyncHubPage} />
        <Route path="/users" component={UsersPage} />
        <Route component={NotFound} />
      </Switch>
    </Shell>
  );
}

export default App;
