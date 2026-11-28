import { Route, Switch } from "wouter";
import Shell from "./shell/Shell";
import Home from "./pages/Home";
import SchedulePage from "./pages/Schedule";
import NotFound from "./pages/NotFound";

function App() {
  return (
    <Shell>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/schedule" component={SchedulePage} />
        <Route component={NotFound} />
      </Switch>
    </Shell>
  );
}

export default App;
